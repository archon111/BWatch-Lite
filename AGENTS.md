# BWatch 维护导航

先读当前请求，再看 `git status --short --branch`、`git log -1 --oneline`。核对相关路径的已暂存、未暂存和未跟踪改动。若有 `.local/HANDOFF.md`，按[交接模板](docs/handoff.md)核实基线、目标和证据，保留他人的工作。旧聊天和[设计](docs/superpowers/specs/2026-12-26-bwatch-modules-design.md)可能描述了尚未实现的功能。

## 查哪个文件

- 排列问题先读[布局算法](src/layout/arrange.js)和[坐标测试](tests/layout.test.js)。
- 选项在[导播面板](src/ui/director.js)的 `updateLayoutPicker()` 和 `setMainLayout()`。主屏偏好按数量保存。
- [坐标](src/layout/geometry.js)的 `directorBoxes()` 给出百分比。[舞台](src/layout/stage.js)和缩略图共用 `placeSlot`。
- 练习见[设置与计时](docs/state-and-timers.md)、[接口、直播间与弹幕](docs/rooms-and-danmaku.md)、[导播、场景与面板](docs/director-and-scenes.md)、[播放与混音](docs/player-and-audio.md)。每个命令生成一份本地资料，复查时追加 `--check`。不要向真实直播间发测试弹幕。

| 问题 | 最小阅读范围 | 纯聊天导出 |
| --- | --- | --- |
| 卡顿、重连和卸载 | [重连](src/player/live/reconnect.js) `handleStreamDisconnectOrError()`、[卡顿](src/player/live/watchdog.js)、[测试](tests/live.test.js) | `npm run context -- live-player` |
| 主站换画质、续播、关闭 | [清理](src/player/vod/runtime.js) `releaseRuntime()`、[时间轴](src/player/vod/timeline.js)、[测试](tests/vod.test.js) | `npm run context -- vod-player` |
| 均衡、优先和免避让 | [调节](src/audio/mixer.js) `updateMixer()`、[采样](src/audio/levels.js)、[测试](tests/audio.test.js) | `npm run context -- mixer` |
| 音量、声像、人声和限幅 | [音频链](src/audio/index.js) `applyRoomAudioState()`、[总线](src/audio/bus.js)、[离线渲染](tests/director_browser.py) | `npm run context -- audio` |
| 主屏恢复、网格和画布拖动 | [调度](src/layout/director.js) `syncDirector()`、[坐标](src/layout/geometry.js)、[导播测试](tests/director.test.js) | `npm run context -- director` |
| 场景内容或位置不对 | [场景数据](src/scenes/model.js) `scenePlan()`、`applySceneData()`、[场景测试](tests/scenes.test.js) | `npm run context -- scenes` |
| 取消、返回、恢复 | [历史](src/scenes/session.js) `switchScene()`、[确认对话框](src/ui/scenes.js)、[场景测试](tests/scenes.test.js) | `npm run context -- scene-history` |
| 停靠、拖动、切页清理 | [侧栏](src/ui/sidebar.js) `resizeSidebar()`、[页面骨架](src/ui/shell.js)、[界面测试](tests/ui.test.js) | `npm run context -- sidebar` |
| 旧配置和布局迁移 | [配置](src/config.js)、[迁移测试](tests/config.test.js) | `npm run context -- config` |
| 设置没有保存 | [脚本存储](src/storage.js)、[保存测试](tests/storage.test.js) | `npm run context -- storage` |
| 分集续播和历史 | [视频存储](src/vod-storage.js)、[历史测试](tests/vod-storage.test.js) | `npm run context -- vod-storage` |
| 任务重复或未停止 | [定时器](src/timers.js)、[虚拟时钟测试](tests/timers.test.js) | `npm run context -- timers` |
| 接口返回异常 | [请求](src/api/http.js) `safeFetchJson()`、[接口测试](tests/api.test.js) | `npm run context -- api` |
| 关注列表加载不全 | [分页器](src/rooms/following.js) `createFollowingPager()`、[分页测试](tests/following.test.js) | `npm run context -- following` |
| 断流、退出与补位 | [中断处理](src/rooms/interruptions.js) `handleWatchedRoomOffline()`、[房间测试](tests/rooms.test.js) | `npm run context -- rooms` |
| 开播提醒、自动观看 | [状态轮询](src/rooms/monitor.js) `checkLiveStatusChanges()`、[房间测试](tests/rooms.test.js) | `npm run context -- monitor` |
| 消息重复、筛选异常 | [消息处理](src/danmaku/messages.js) `handleDanmuCmd()`、[筛选测试](tests/danmaku.test.js) | `npm run context -- danmaku` |
| 弹幕断线、解包 | [连接](src/danmaku/socket.js) `connectRoomDanmakuWs()`、[协议测试](tests/socket.test.js) | `npm run context -- socket` |
| 草稿和发送目标 | [目标检查](src/danmaku/composer.js) `sendLiveDanmaku()`、[模拟发送](tests/composer.test.js) | `npm run context -- composer` |

- [入口](src/main.js)负责组装和启动。[来源](src/player/sources.js)统一判断补位和混音能力，主站槽位为字符串 `vod`，直播槽位为数字。
- [油猴头](src/metadata.txt)由[构建脚本](scripts/build.js)放在首行。根目录 BWatch.js 是生成文件。先看 `git diff -- src scripts tests docs`，仅在核对成品时读相应片段。
- [自动发布](.github/workflows/userscript.yml)在 main 上构建并验证，按[版本规则](scripts/release.js)自动升补丁号。排查先看[测试](tests/release.test.js)和[验收手册](docs/verification.md)。推送前核对远端机器人提交，仍须用户授权。

| 症状 | 从这里开始 |
| --- | --- |
| 启动与设置 | [页面骨架](src/ui/shell.js) `injectStylesAndMountShell()`、[设置](src/ui/settings.js) |
| 画面挂载和移除 | [舞台同步](src/layout/grid.js) `syncGridSlots()`、[常规预设](src/layout/classic.js) |
| 关注分页 | [关注面板](src/ui/rooms/following.js) `renderFollowingTab()`、[子页入口](src/ui/rooms/tabs.js) |
| 切流或切换纯音频 | [直播加载](src/player/live/stream.js) `loadStreamIntoInstance()`、[实例](src/player/live/index.js)、[混音面板](src/ui/mixer.js)、[切流测试](tests/stream.test.js) |
| 主站解析与嵌入切换 | [直接播放](src/player/vod/playback.js) `startVodDashPlayback()`、[主站卡片](src/player/vod/tile.js) |
| 开播提示与通知音 | [通知](src/ui/notifications.js) `triggerLiveStartAlert()`、[提醒列表](src/ui/rooms/alerts.js) |
| 弹幕输入与表情 | [弹幕面板](src/ui/danmaku.js) `syncComposer()`、[弹窗](src/ui/popups.js) |
| 样式覆盖 | [加载顺序](src/styles/index.js)、[舞台](src/styles/stage.css)、[收起状态](src/styles/collapsed.css) |

## 修改与验证

1. 新功能先找已有相近行为和断言。维持普通页只挂入口、导播页才启动。不要把真实账号、房间、凭据或个人配置写入提交和示例。
2. 初次用 `npm ci`。用 `npm run check:build` 查差异，避免覆盖手改成品。修改源码后运行 `npm run build`、`npm run verify` 和 `python tests/director_browser.py`。双浏览器、独立油猴和回退见[整体验收](docs/verification.md)。离线测试不证明真实拉流或油猴更新。
3. 关键步骤后记录进度、未验证项和下一步。换会话后重新查证。只有实测结果才能写通过。不要自行推送。
4. 布局资料使用 `npm run context -- layout`。所有导出都先按[维护教程](docs/maintenance.md)人工复核。新增模块时同步更新索引、导航与验证用例。
