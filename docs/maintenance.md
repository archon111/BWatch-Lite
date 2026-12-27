# 从三屏布局学会独立维护 BWatch

## 先认识文件

油猴安装和更新的文件是 [BWatch.js](../BWatch.js)。[入口](../src/main.js)在普通直播页挂一个按钮，仅在导播页初始化界面和监控。[布局模块](../src/layout/arrange.js)只接收数字、画面标识和偏好，不操作 DOM。按需阅读[配置与计时](state-and-timers.md)、[接口与弹幕](rooms-and-danmaku.md)、[导播、场景与面板](director-and-scenes.md)、[播放与混音](player-and-audio.md)。其他问题按[导航](../AGENTS.md)搜函数名。

在有 Git 的检出目录使用 Node.js 20 或以上版本。首次执行 `npm ci` 安装锁定的开发依赖。Windows 如遇 PowerShell 限制，可用 `npm.cmd` 替代 `npm`。使用 `npm run check:build` 只读比较源码与成品。当它报不一致时，先通过 `git status --short` 和 `git diff -- src BWatch.js` 分清哪边有临时修改，备份后再构建。

## 练习一：最后一块画面为什么偏左

假设三路主屏排两列，点击“等大居中”却依然靠左。打开浏览器开发工具，在调试器中搜索 `packSlots`。多个地方会请求布局，包括缩略图。看调用栈，优先检查由 `directorBoxes` 发起、含三路主屏的那次调用。

1. 在[导播面板](../src/ui/director.js)的 `setMainLayout` 观察 `lastRow` 是否为 `center`，以及保存偏好的键是否等于当前主屏数。如果选项本身没出现，先检查 `updateLayoutPicker` 中的余数条件。排满的最后一行没有对齐按钮。
2. 在 `packSlots` 里给计算 offset 的语句下断点，检查最后一块的 `columns = 2`、`cells = 1` 和 `width = 50`。剩余空间为 50%，左右各分 25%。整个舞台都是主屏区时，第三块坐标应为 `[25, 50, 50, 50]`。
3. 在[舞台](../src/layout/stage.js)的 `placeSlot` 查看最终坐标。此处用 CSS 为每边留出 3 像素间隙。逻辑值正确而外观异常时，再检查渲染和样式。

不打开直播也能验证算法。在仓库根目录运行：

```sh
node --input-type=module -e "import {packSlots} from './src/layout/arrange.js'; console.log(packSlots([1,2,3], {width:1280,height:720}, 0, 100, {mode:'custom',columns:2,lastRow:'center'})[3])"
node --test tests/layout.test.js
```

## 练习二：从油猴临时修复回到源码

1. 在独立的测试配置中保留同版本副本，避免两个脚本同时运行。若已直接修改油猴，先将完整临时版与版本号保存在仓库外，更新可能覆盖它。
2. 将临时版与同版本的原始成品比较。通过 `//! src/layout/arrange.js` 这样的标记及函数名找到对应源码。成品的排版可能变化，只移入实际修改。为原来的异常增加一个会失败的测试。
3. 修改源码后先运行相关测试，再用 `npm run build` 生成根目录成品。运行 `npm run verify` 检查成品和全部 Node 用例。构建不会替换油猴里已安装的内容，也不会自动发布。
4. 安装 Python 的 Playwright 包（`python -m pip install playwright`）和 Chrome，运行 `python tests/director_browser.py`。浏览器用模拟数据验证布局及场景，正式脚本的两种入口也会直接加载。真实拉流、重连音频和更新仍需另外实测。
5. 在干净的油猴测试配置中载入新成品，重做最初的操作并比较结果。演练时撤回自己加的示例修改后重新构建，保留其他人的更改。详见[整体验收与回退](verification.md)。

新功能练习：如果想支持“等大靠右”，可先在[布局测试](../tests/layout.test.js)加入右对齐的预期 `[50, 50, 50, 50]`，再改 `packSlots` 的等宽判断和偏移、`updateLayoutPicker` 的选项、[浏览器断言](../tests/director_browser.py)和说明。当前尚未提供该选项。

## 换模型或在对话压缩后继续

能访问仓库的助手从 [AGENTS.md](../AGENTS.md) 开始。可用[本地交接模板](handoff.md)记录当前任务。先用 `git status --short` 找出未跟踪文件，再用 `git diff` 和 `git diff --cached` 分别核对未暂存、已暂存的改动。遇到“已完成”之类的旧记录，先看它对应哪个提交和哪种测试。

例如旧摘要说“断流重连三次，浏览器验证过真实线路”，先查[重连分支](../src/player/live/reconnect.js)的 `MAX_RECONNECT_ATTEMPTS` 和[浏览器模拟](../tests/director-setup.js)。目前上限为五次，导播用例替换了拉流函数。代码能证明重试上限，真实线路仍需另测。

纯聊天时运行以下命令，第一条会覆盖上次生成的同名文件，第二条只做比较。

```sh
npm run context -- layout
npm run context -- layout --check
```

- 输出在 `.local/context-layout.md`。来源是工作区，可能包括你尚未提交的布局修改。文件头列出基线、相关文件状态和省略范围。正常检查也需要 Git 仓库。
- [模块索引](../scripts/modules.js)列出各任务的取材范围，按[导航](../AGENTS.md)选择命令。默认以 12,000 个 Unicode 码点为上限。追加 `--limit 8000` 可减小上限，检查时要传同一数值。先舍弃次要的完整片段，仍放不下就报错。不同模型的 Token 数会有差异。
- 导出只读取[索引](../scripts/modules.js)列出的片段，不读本地交接原文、油猴存储、历史对话或完整差异。隐私规则只能识别常见模式。若命令失败，旧文件可能还在，请勿继续分享。即使成功也请逐段复核，特别是新加的代码、注释和测试样例。
- 检查通过后，在要粘贴的副本里填入脱敏任务，保留原始快照用于比较。可以问“第三块画面横坐标如何计算？列出代码依据、待验证项和最小补充材料”。缺少计算代码时，请模型指出需要哪个函数。不要将推测或测试代码当作测试结果。
- 收到建议后再次检查快照。快照仅比对基线、选中内容和状态，其他代码的影响还要结合 Git 和测试判断。过期就刷新资料。最后在本地执行修改和验证。

扩展导出范围时，在索引中明确列出必要的文件、完整函数或固定边界，以无隐私的合成样例补充 [context 测试](../tests/context.test.js)。没有登记的模块应当报错。
