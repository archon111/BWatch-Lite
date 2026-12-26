# 设置没有保存，还是任务重复执行？

先区分配置恢复、延迟写入、媒体进度和定时回调。下表列出可以独立验证的入口。测试全部使用模拟数据，无需登录。

| 现象 | 第一个断点 | 独立测试命令 |
| --- | --- | --- |
| 旧布局或收藏异常 | [createState](../src/config.js) | `node --test tests/config.test.js` |
| 改完设置刷新后丢失 | [createSettingsStore](../src/storage.js) 内的 flush | `node --test tests/storage.test.js` |
| 主站续播位置异常 | [loadVodProgressSec](../src/vod-storage.js) | `node --test tests/vod-storage.test.js` |
| 切换面板后仍在刷新 | [createTimers](../src/timers.js) 内的 start 和 cancel | `node --test tests/timers.test.js` |

## 练习一　旧设置经历了什么

在 [main.js](../src/main.js) 搜索 `createState(settings.load(), ALL_PRESETS)`。配置从油猴的 `bwatch_monitor_ui_v3` 读取。默认值每次独立创建，已有设置会覆盖对应默认值。进入导播时，`state.director` 与界面持有的 `director` 必须指向同一个对象。场景切换沿用现有对象，不能留下一份过期的引用。

用下面的命令观察旧版双屏方向如何迁移。结果应为 `{ mode: 'vertical', lastRow: 'stretch' }`。

```sh
node --input-type=module -e "import {createState} from './src/config.js'; console.log(createState({director:{pairDirection:'vertical'}}).director.layoutByCount[2])"
```

如果已有两路偏好，沿用它。手动保存的布局采用相同迁移规则。收藏合并还要保留提醒、自动观看和开播状态，详见同一文件中的 `normalizeSavedRooms`。分享问题时请用模拟数据，避免复制实际配置和历史记录。

## 练习二　150 毫秒内改两次设置

第一次更改调用 `saveState`，保存模块记住状态并启动计时。第 100 毫秒再改一次，到第 150 毫秒只写一次最新值。连续拖动时也能定期落盘。若页面在写入前触发 `pagehide`，直接执行 `flush` 并取消原定时任务。浏览器进程异常退出时，不能依赖页面事件保证落盘。

在 [保存测试](../tests/storage.test.js) 中修改 `clock.tick(49)` 为 `clock.tick(50)`，观察哪条断言首先失败，再恢复该行。这一毫秒刚好跨过首次写入时刻。写入成功后才由入口决定是否刷新场景提示，存储模块不操作界面。

主站视频另用站点 localStorage 存储。分集进度键为 `bw_vod_progress_v1`，最多保留 100 条，优先用 cid 区分分集。开头 3 秒和片尾不续播。历史键为 `bw_vod_history_v1`，同一合集合并，最近 20 项排在前面。浏览器限制站点存储时仍允许播放。

## 练习三　定位一个没有停止的定时器

先确定任务归谁管理。同一任务表内的同名任务会替换旧任务，不能让两个房间共享同一个重连任务。

| 所有者 | 任务和清理时机 |
| --- | --- |
| 页面 | `initialCheck` 3.5 秒后首检，`livePoll` 周期最短 15 秒。改变周期时替换原任务。关闭开播提醒仍可能需要监控下播 |
| 混音 | `mix` 每 100 毫秒处理自动响度或优先避让。显示电平的 `meters` 每 80 毫秒运行，切走、隐藏或折叠时停止并释放分析节点 |
| 单个房间 | `watchdog` 检查卡顿，`heartbeat` 为弹幕心跳。切流时保留弹幕任务，移除房间时全部取消 |
| 断流记录 | `replacement` 控制补位，`retry` 检查是否重新开播。恢复或移除时一起停止 |
| 提醒卡片 | 以卡片对象为键。鼠标悬停暂停，关闭或因数量限制被挤出时取消旧倒计时 |

新增延迟任务用 `after`，重复任务用 `every`。需要等待后再继续的操作用 `wait`，取消时它会返回 false，调用方必须退出。清理计时器不能撤回已发出的请求，异步返回后仍要检查房间实例和加载序号。

[侧栏](../src/ui/sidebar.js)切页时会停止[电平表](../src/ui/meters.js)，后台自动均衡由[混音器](../src/audio/mixer.js)中的 `syncMixTimer` 负责。[离线浏览器测试](../tests/director_browser.py) 会记录仍在运行的任务和可见性监听器，循环切换混音与布局，并模拟移除房间。运行 `python tests/director_browser.py` 或 `python tests/director_browser.py --browser firefox`。它们不覆盖真实直播线路与网络重连。

## 换模型

按[维护导航](../AGENTS.md)选择一个导出范围。导出取仓库代码与模拟测试，默认不读取浏览器存储或交接原文。配置快照仅覆盖默认值、布局与字段迁移，收藏的具体合并逻辑请在本地查看。检查生成内容后再自行决定是否分享。
