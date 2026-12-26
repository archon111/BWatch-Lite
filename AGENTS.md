# BWatch 维护导航

先读当前请求，再看 `git status --short --branch`、`git log -1 --oneline`。核对相关路径的已暂存、未暂存和未跟踪改动。若有 `.local/HANDOFF.md`，按[交接模板](docs/handoff.md)核实基线、目标和证据，保留他人的工作。旧聊天和[设计](docs/superpowers/specs/2026-12-26-bwatch-modules-design.md)可能描述了尚未实现的功能。

## 查哪个文件

- 排列问题先读[布局算法](src/layout/arrange.js)和[坐标测试](tests/layout.test.js)。
- 界面调用顺序见[入口](src/main.js)的 `updateLayoutPicker()` → `setMainLayout()` → `directorBoxes()` → `placeSlot()`。
- 练习见[设置与计时](docs/state-and-timers.md)、[接口、直播间与弹幕](docs/rooms-and-danmaku.md)。每个命令生成一份本地资料，复查时追加 `--check`。不要向真实直播间发测试弹幕。

| 问题 | 最小阅读范围 | 纯聊天导出 |
| --- | --- | --- |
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

- 其余业务暂在 [src/main.js](src/main.js)。按下表搜索函数，按需展开调用方。
- [油猴头](src/metadata.txt)由[构建脚本](scripts/build.js)放在首行。根目录 BWatch.js 是生成文件。先看 `git diff -- src scripts tests docs`，仅在核对成品时读相应片段。

| 症状 | 在 main.js 中找 |
| --- | --- |
| 启动与设置 | `injectStylesAndMountShell()`、`saveState()` |
| 下播后重排 | `syncGridSlots()`、`syncDirector()` |
| 关注分页 | `renderFollowingTab()`、`bindRoomSubEvents()` |
| 播放与混音 | `handleStreamDisconnectOrError()`、`updateMixer()` |
| 弹幕与场景 | `syncComposer()`、`scenePlan()`、`applySceneData()` |

## 修改与验证

1. 新功能先找已有相近行为和断言。维持普通页只挂入口、导播页才启动。不要把真实账号、房间、凭据或个人配置写入提交和示例。
2. 初次用 `npm ci`。先用 `npm run check:build` 查差异，避免覆盖手改成品。修改源码后运行 `npm run build`、`npm test` 和 `python tests/director_browser.py`。离线测试不证明真实拉流或油猴更新。
3. 关键步骤后记录进度、未验证项和下一步。换会话后重新查证。只有实测结果才能写通过。不要自行推送。
4. 布局资料使用 `npm run context -- layout`。所有导出都先按[维护教程](docs/maintenance.md)人工复核。新增模块时同步更新索引、导航与验证用例。
