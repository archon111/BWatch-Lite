# BWatch 维护导航

先读当前请求，再看 `git status --short --branch`、`git log -1 --oneline`。核对相关路径的已暂存、未暂存和未跟踪改动。若有 `.local/HANDOFF.md`，按[交接模板](docs/handoff.md)核实基线、目标和证据，保留他人的工作。旧聊天和[设计](docs/superpowers/specs/2026-12-26-bwatch-modules-design.md)可能描述了尚未实现的功能。

## 查哪个文件

- 排列问题先读[布局算法](src/layout/arrange.js)和[坐标测试](tests/layout.test.js)。要追界面时按[索引](scripts/modules.js)查 `updateLayoutPicker()` → `setMainLayout()` → `directorBoxes()` → `placeSlot()`。
- 配置、保存与计时问题按[排错教程](docs/state-and-timers.md)先查下面一行。每个命令生成一份本地资料，复查时追加 `--check`。

| 问题 | 最小阅读范围 | 纯聊天导出 |
| --- | --- | --- |
| 旧配置和布局迁移 | [配置](src/config.js)、[迁移测试](tests/config.test.js) | `npm run context -- config` |
| 设置没有保存 | [脚本存储](src/storage.js)、[保存测试](tests/storage.test.js) | `npm run context -- storage` |
| 分集续播和历史 | [视频存储](src/vod-storage.js)、[历史测试](tests/vod-storage.test.js) | `npm run context -- vod-storage` |
| 任务重复或未停止 | [定时器](src/timers.js)、[虚拟时钟测试](tests/timers.test.js) | `npm run context -- timers` |

- 其余业务暂在 [src/main.js](src/main.js)。按下表搜索函数，按需展开调用方。
- [油猴头](src/metadata.txt)由[构建脚本](scripts/build.js)放在首行。根目录 BWatch.js 是生成文件。先看 `git diff -- src scripts tests docs`，仅在核对成品时读相应片段。

| 症状 | 在 main.js 中找 |
| --- | --- |
| 启动与设置 | `injectStylesAndMountShell()`、`saveState()` |
| 下播后重排 | `handleWatchedRoomOffline()`、`syncGridSlots()` |
| 关注分页 | `fetchFollowingPage()`、`renderFollowingTab()` |
| 播放与混音 | `handleStreamDisconnectOrError()`、`updateMixer()` |
| 弹幕与场景 | `sendLiveDanmaku()`、`scenePlan()`、`applySceneData()` |

## 修改与验证

1. 新功能先找已有相近行为和断言。维持普通页只挂入口、导播页才启动。不要把真实账号、房间、凭据或个人配置写入提交和示例。
2. 初次用 `npm ci`。先用 `npm run check:build` 查差异，避免覆盖手改成品。修改源码后运行 `npm run build`、`npm test` 和 `python tests/director_browser.py`。离线测试不证明真实拉流或油猴更新。
3. 关键步骤后记录进度、未验证项和下一步。换会话后重新查证。只有实测结果才能写通过。不要自行推送。
4. 布局资料使用 `npm run context -- layout`。所有导出都先按[维护教程](docs/maintenance.md)人工复核。新增模块时同步更新索引、导航与验证用例。
