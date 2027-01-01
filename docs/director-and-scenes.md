# 查一个画面问题，需要读哪些代码

先按症状选一条路径。能读仓库时从表中打开文件，纯聊天时在本地执行最后一列的命令，复查内容后再分享。油猴里可以直接搜索函数名或模块路径。

| 看到什么 | 先找哪段代码 | 导出命令 |
| --- | --- | --- |
| 三屏降到两屏后排列不对 | [主屏选项](../src/ui/director.js)里的 `setMainLayout` 和[列数算法](../src/layout/arrange.js) | `npm run context -- layout` |
| 画面拖不动、恢复纯音频后主屏顺序不对 | [主屏同步](../src/layout/director.js)和[坐标计算](../src/layout/geometry.js) | `npm run context -- director` |
| 场景漏了画面、位置或偏好 | [保存字段与还原](../src/scenes/model.js) | `npm run context -- scenes` |
| 点取消却切换、返回后丢失临时修改 | [冲突确认](../src/ui/scenes.js)和[历史](../src/scenes/session.js) | `npm run context -- scene-history` |
| 侧栏方向、尺寸或切页清理异常 | [侧栏](../src/ui/sidebar.js)和[外壳](../src/ui/shell.js) | `npm run context -- sidebar` |

## 练习一　为什么网格里的两块画面会一起动

从[舞台](../src/layout/stage.js)的 `dragSlot` 开始。按下鼠标时复制坐标，移动距离除以舞台宽高换成百分比。每次移动都用按下时的副本做起点，避免把同一段距离累加多次。坐标数组依次表示左边、顶边、宽度和高度。

用两个等宽区域试一次。以下命令只运行本地 JavaScript。

```sh
node --input-type=module -e "import {resizeGrid} from './src/layout/geometry.js'; console.log(resizeGrid({order:[1,2],locked:[]},{1:[0,0,50,100],2:[50,0,50,100]},1,12.3,0))"
```

边界向右移动 12.3 个百分点，按半个百分点取整后，左侧宽度变成 62.5%，右侧宽度变成 37.5%。改为 `locked:[2]` 再运行，会得到 `null`。这次移动会影响已锁定的邻居，所以两边都保持原位。自由画布则用 `canvasBox` 单独调整选中区域。

- 首次切换时，`directorBoxes` 可以从另一模式生成初始坐标。此后分别读写 `director.grid` 和 `director.canvas`。多主屏读 `layoutByCount` 选主屏排列；智能副屏网格由 `computeMultiLayout` 统一计算，舞台与预览共用坐标。所有副屏一次显示，目标宽度默认 320 px，仅在不缩小主屏实际画面的前提下回收留白。
- 切到不占画面的纯音频时，`syncDirector` 把主屏原序号放进 `hiddenMains`。关闭来源会丢弃该记录。临时隐藏也会清理旧坐标和锁定，恢复时只找回主屏顺序。
- 坐标正确但画面丢失时，看[容器切换](../src/layout/grid.js)里的 `syncGridSlots`。播放实例由[直播模块](../src/player/live/index.js)的 `syncRoomPlayers` 管理。拖动期间只重新定位，松手后再同步。
- 运行 `node --test tests/director.test.js tests/layout.test.js`。浏览器交互步骤可搜索[离线回归](../tests/director_browser.py)中的 `resize_tile`。

## 练习二　返回上一场景与恢复进入前有何区别

假设同一主副屏数量组合下，日常主屏设定 70%，场景 A 保存为 50%，临时调到 80% 后切换到 B。此时返回上一场景应当得到 80%，重新应用 A 得到 50%，恢复进入前得到 70%。实际比例可能因留白而临时调整，不覆盖设定值；新组合默认智能比例。旧场景无法确定原组合时保留「应用旧比例」按钮。在[场景测试](../tests/scenes.test.js)中搜索 `ratioByCount`，运行 `node --test tests/scenes.test.js` 验证。

1. 在 `switchScene` 观察 `origin` 和 `previous`。前者保留首次进入前的状态，后者保留上一场景离开时的临时状态。手动保存才会更新场景本身。
2. 在 `scenePlan` 检查候选播放列表。需要处理冲突时，由 `confirmScene` 等待选择。取消后不应进入 `applySceneData`。确认时若列表已变，要重新选择。
3. 在 `applySceneData` 查看数据和位置映射。最后由入口的 `syncScenePlayback` 同步播放、混音与弹幕面板。单独退出场景只还原日常布局，保留当前播放。
4. 若要增加可选保存项，同步检查 `sceneFields`、`captureScene`、`applySceneData` 和界面中的预设范围。先写两条测试，分别覆盖勾选后的还原以及未勾选时保留当前值。旧场景可能没有新字段。避免保存临时地址、账号数据、弹幕草稿或发送目标。

## 练习三　切走面板后，还有哪些任务在运行

[侧栏](../src/ui/sidebar.js)先停止电平表、关闭输入弹窗，再决定是否释放关注页观察器。关注页自己的刷新保留已加载卡片，切换到其他页才释放。后台混音可独立运行。运行 `node --test tests/ui.test.js` 检查调用顺序。

增加直播间子页时，从[子页入口](../src/ui/rooms/tabs.js)分派到独立渲染函数，在[入口](../src/main.js)组装它需要的依赖。页面级监听器在 `createShell` 挂载时绑定，避免每次重绘叠加。修改样式可从开发工具中的类名搜索 [CSS 目录](../src/styles/)，按[加载顺序](../src/styles/index.js)检查后面的规则是否覆盖前面。构建会将样式内嵌到同一份油猴脚本。

修改源码后执行 `npm run build`、`npm test` 和[离线浏览器测试](maintenance.md)。这些步骤不会测出真实线路、音质或油猴自动更新是否正常。
