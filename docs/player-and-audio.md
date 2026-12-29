# 从播放故障追到混音链

先在[来源](../src/player/sources.js)分清画面和声音的状态。直播用数字，主站视频用 `"vod"`。能调音量由 `canMix` 判断，能否在主屏下播时补位由 `isPlayable` 判断。纯音频可以调音量，但不参与画面补位。官方嵌入可以显示画面，音量由嵌入播放器自行控制。

在油猴编辑器里可按文件路径或函数名搜索。修改仓库源码后，运行 `npm run build`、`npm test`。手动修复和回退见[维护教程](maintenance.md)。

## 练习一　切线后，旧的重连为什么不应生效

1. [直播实例](../src/player/live/index.js)的 `syncRoomPlayers` 对比观看列表，创建或移除卡片。[直播加载](../src/player/live/stream.js)在新一轮加载开始时递增 `loadSeq`，撤销上一轮的延迟、重连与卡顿检查。
2. [重连模块](../src/player/live/reconnect.js)先显示检查提示，最多等 4 秒。确认下播交给[中断处理](../src/rooms/interruptions.js)，超时或请求失败按临时断流处理。五次重试分别等待 1.2、2.4、3.6、6、7.5 秒，再失败就显示手动重连。等待后既要检查加载序号，也要检查实例本身。同一房间关闭后重新添加，序号可能相同。
3. 打开[直播测试](../tests/live.test.js)，在 `clock.tick(ms-1)` 后观察请求记录。再推进一毫秒才会触发加载。试把等待期间的房间实例换成另一个同序号对象，旧重试应被忽略。运行 `node --test tests/live.test.js`。
4. 卡住但没有错误时先看[卡顿检测](../src/player/live/watchdog.js)。视频和纯音频每 2 秒检查一次播放进度。播放中停滞 6 秒、引擎挂载后等候起播 12 秒才触发恢复。等待 `play()` 时已经释放加载锁，单线路也可以重试。暂停、浏览器阻止播放、隐藏页面且已静音时跳过。
5. 为什么听到一瞬声音后还要继续监控？[播放事件](../src/player/live/tiles.js)可能只触发一次，随后又卡住。核查和退避期间保留监控。等待结束时若进度已推进，就保留原线路。连续 3 次采样都在播放才清零重试次数。可在[切流测试](../tests/stream.test.js)中对比进度恢复、暂停和核查超时，运行 `node --test tests/stream.test.js`。
6. 如果在连接中选了另一条线路却没切换，检查 `requestKey` 是否同时包含画质、纯音频和线路。HLS 另有[短时恢复](../src/player/live/hls.js)。切流只[卸载引擎](../src/player/live/engine.js)，房间移除才释放弹幕连接和音频链。

## 练习二　同一个视频，换画质和关闭有什么区别

从[主站卡片](../src/player/vod/tile.js)的画质按钮进入[播放流程](../src/player/vod/playback.js)。[索引探测](../src/player/vod/segments.js)先检查主备地址和预设范围，再尝试从文件中找到索引。[清单](../src/player/vod/manifest.js)引用实际选中的音视频地址。缺失索引时可降级到[原生 MP4](../src/player/vod/mp4.js)。已经接入音频链的窗口遇到跨域直连限制时，会提供嵌入选项。

- 换画质时沿用原来的媒体元素，先保存播放进度，再释放旧解码器和临时地址。同一元素要复用原来的音频节点。
- 关闭视频或切换嵌入时不再复用元素。[清理入口](../src/player/vod/runtime.js)负责停止采样、断开节点、释放临时地址和销毁旧播放实例。
- 进度异常先看[时间轴](../src/player/vod/timeline.js)的 `effectiveResumeSec`。换画质传入的有效位置优先，否则读取[分集记录](../src/vod-storage.js)。字幕和倍速见[播放选项](../src/player/vod/options.js)，拖动见[进度条](../src/player/vod/seek.js)。

在[主站测试](../tests/vod.test.js)里找 `reuse`，比较两种路径释放的资源。运行 `node --test tests/vod.test.js tests/vod-storage.test.js`。

## 练习三　调到 300% 后，为什么两路声音还不一样

在[音频链](../src/audio/index.js)的 `applyRoomAudioState` 打断点，先确认来源和媒体类型。原生直连上限为 100%。可用的 blob 媒体在上下文运行后接入 Web Audio。接入后从下列位置逐段排查。

| 顺序 | 检查内容 |
| --- | --- |
| 人声滤波、手动增益 | `voiceDb` 调整语音频段，不能分离人声。300% 对应 `gainNode.gain.value` 为 3，静音时为 0 |
| [自动均衡](../src/audio/mixer.js) | 在手动增益后采样，补偿限制在正负 12 dB。主站默认跳过，可单独设置 |
| 压缩、避让和声像 | 优先来源超过 −36 dB 时触发避让，保持 450 毫秒。纯音频默认免避让，每路仍可单独覆盖 |
| [总线](../src/audio/bus.js) | 开启限幅后，所有接入的来源汇总后再经过压缩和软限幅。提示音独立播放 |

[混音面板](../src/ui/mixer.js)的标准档（0 dB）对应 −24 dBFS RMS。「偏响（+3 dB）」仍把绝对目标 −21 存入 `levelTarget`。若两路的平均电平稳定在 −30 和 −18 dBFS RMS，均衡会分别调高约 9 dB、调低约 3 dB。[实时标记](../src/ui/meters.js)直接读取 `autoGain`。避让和压缩也会影响输出，因此不能用输入、输出之差推算均衡量。

相同增益会把各自的幅度乘以同一个倍数，原始录音的响度差异仍会存在。运行 `node --test tests/audio.test.js` 核对优先和免避让。再运行 `python tests/director_browser.py --browser chrome` 或 `--browser firefox`，查看[离线渲染用例](../tests/director_browser.py)的 `check_audio`。它从手动增益后取样，验证 0.0625 乘以 3 得到 0.1875，再给总线送入大信号，检查峰值是否受控。样本在内存中渲染，不播放声音。

## 给纯聊天模型准备材料

按问题运行 `npm run context -- live-player`、`npm run context -- vod-player`、`npm run context -- mixer` 或 `npm run context -- audio`。追加 `--check` 复查。只分享确认过的片段和合成数据，不附带真实播放地址、请求头、观看记录或个人配置。离线测试不能证明线上线路、听感或油猴更新正常。
