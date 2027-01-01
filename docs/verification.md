# 从源码到油猴的整体验收

平时改一处功能，先按[维护导航](../AGENTS.md)找到对应测试，再执行下面的日常检查。跨模块改动或准备发布时，再做干净重建和浏览器验证。所有命令在仓库根目录执行，Windows 可将 `npm` 换成 `npm.cmd`。

## 日常检查

首次检出需要 Git、Node.js 20 或更高版本和 `npm ci`。先查看工作区，再决定是否重新构建。

```sh
git status --short --branch
git log -1 --oneline
git diff --stat
git diff --cached --stat
npm run check:build
```

若成品不一致，先检查 `git diff -- src scripts` 和 `git diff --cached -- src scripts`。根目录成品或油猴编辑器里有临时修改时，先单独备份，按[临时修复回迁练习](maintenance.md)把差异带回源码。确认源码包含要保留的改动后再运行下列命令。

```sh
npm run build
npm run verify
```

`verify` 不覆盖成品。它依次比较源码与成品、检查单文件语法、运行 Node 测试。测试会检查脚本头、路径标记、排错入口重名、文档链接和导出命令。它不启动浏览器。

## 从干净提交重建

从当前仓库克隆到一个尚不存在的同级目录。这个副本只含已提交内容，开始前后都用 `git rev-parse HEAD` 确认基线。以下路径仅作示例。

```sh
git rev-parse HEAD
git clone --no-hardlinks --single-branch . ../bwatch-check
cd ../bwatch-check
git rev-parse HEAD
git status --porcelain
npm ci
node -e "require('node:fs').renameSync('BWatch.js','original.txt')"
npm run build
node -e "const fs=require('node:fs'); if (!fs.readFileSync('BWatch.js').equals(fs.readFileSync('original.txt'))) throw Error('BWatch.js differs')"
npm run verify
```

克隆完成时 `git status --porcelain` 应无输出。只在新副本中改名，保留原文件供逐字节比较。若比较失败，检查锁文件、换行、脚本头和第一处差异。不要把副本里的 `original.txt` 带回项目。缓存已齐全时也可用 `npm ci --offline --no-audit --no-fund`。

## 离线浏览器回归

首次安装 Python 的 Playwright 包和本机 Chrome，Firefox 用 Playwright 配套版本。

```sh
python -m pip install playwright
python -m playwright install firefox
python tests/director_browser.py --browser chrome
python tests/director_browser.py --browser firefox
```

如果希望直接观察测试窗口，可在 Windows 桌面运行：

```sh
python tests/director_browser.py --browser chrome --layout-only --headed --slow-mo 450 --hold 20
python tests/director_browser.py --browser firefox --layout-only --headed --slow-mo 450 --hold 20
```

这是独立测试浏览器，加载离线模拟房间。不会访问真实 B 站、修改日常浏览器配置或发送弹幕。终态保留 20 秒后自动关闭；完整回归仍使用上面的默认命令。

| 检查 | 实际执行 | 模拟或未覆盖 |
| --- | --- | --- |
| 两种入口 | [正式成品](../BWatch.js)挂入口或启动导播台，检查没有测试对象 | 空白页面和油猴存储接口 |
| 导播、场景、关注和下播 | [测试入口](../tests/build-director.js)从源码在内存打包，检查按钮、坐标、实例数与加载次数 | [测试替身](../tests/director-setup.js)接管拉流和自动轮询，网络响应由[用例](../tests/director_browser.py)提供 |
| 智能副屏网格 | 2 主 + 4/6/10 副屏，舞台与缩略图坐标一致，窗口缩放、比例记忆、换位、锁定和放大恢复无额外拉流 | 离线模拟画面，不验证实际直播清晰度 |
| 播放器和混音 | 正式成品切换播放方式、清理资源，浏览器音频节点离线渲染 | [模拟媒体和解码器](../tests/player_browser.js)，不验证线上播放或听感 |
| 直播卡顿恢复 | 正式成品在视频和纯音频下遇到短暂播放、自然恢复、再次停滞和核查超时，检查对应房间的重载次数 | [离线用例](../tests/director_browser.py)用虚拟时钟推进时间，模拟媒体进度和接口响应 |

只改了源码但没重建时，两类用例可能运行不同版本。先让 `npm run verify` 通过。导播用例若提示找不到挂载点，检查[入口](../src/main.js)末尾的 `//! src/main.js | mount BWatch` 是否唯一。

## 隔离验证油猴更新

用新建、未登录、关闭同步的浏览器配置和油猴。只在临时配置里允许扩展运行用户脚本。不要导入日常脚本、历史配置或账号数据。每种浏览器单独做一次。

1. 在仓库外建一个空目录，放入同名脚本的旧版副本，文件名为 `BWatch.user.js`。仅在测试副本中把 `@version` 调低，并把 `@updateURL` 和 `@downloadURL` 都改为 `http://127.0.0.1:8765/BWatch.user.js`。保留 `@name` 和 `@namespace`。不要在油猴编辑器内改版本，以免触发本地修改提示。
2. 只在这个仅含测试文件的目录中运行 `python -m http.server 8765 --bind 127.0.0.1`。在临时配置中打开上面的地址，确认油猴显示预期名称和旧版本，再安装。若浏览器只显示源码，可从油猴的实用工具按地址导入。
3. 打开普通直播站页面，确认只出现一个导播入口。打开 `/bwatch`，确认出现舞台且没有重复入口。把侧栏停靠到左侧，关掉页面重新打开，确认仍在左侧。可用自动化工具拦截这两个页面并返回空白 HTML。直接访问网站会产生真实网络请求。
4. 用新成品的副本替换目录中的同名文件。两个测试地址保持不变，版本高于旧版。到油猴的「已安装脚本」点该行「最后更新」下的时间。核对本地服务收到请求、面板刷新后版本变新、列表里只有一份脚本。重新打开两种页面并检查侧栏。直接重新安装只验证覆盖安装。
5. 按 Ctrl+C 停止本地服务，关闭临时配置。正式文件中的两个地址应与[脚本头](../src/metadata.txt)一致。测试文件只能留在临时目录。

手动触发更新只能确认这次本地版本比较、下载和安装。GitHub 可达性、缓存和定时检查需在正式发布后另行验证。相同版本号不适合验证升级。

## 自动发布排查

- 在 GitHub 的 Actions 中打开 `Build BWatch userscript`，核对运行对应的 `main` 提交。需要补建时可选「Run workflow」并选择 `main`，此时用当前已提交的成品作对照。手动运行不会为相同成品再升版。
- 测试失败时机器人不会提交。修复源码后推送即可重试。若手工把成品直接推到 `main`，它会立刻出现在更新地址上，因此建议只提交源码，让工作流在验证后写成品。
- 若一次推送同时改了 `BWatch.js`，但源码无法重建该成品，自动发布会停止。先对比差异，将要保留的修改移回 `src/`，重新构建并核对后再提交。手动运行以当前成品为基线，无法代替本次推送前后的差异检查。
- 报版本错误时检查 `src/metadata.txt` 中唯一的 `@version`。使用三段数字，避免降级。要发布旧代码的修正，也应使用比线上更高的版本。
- 写入被拒绝时检查仓库 Actions 权限和 `main` 的分支保护。若必须走拉取请求，在开发分支手动升版、运行 `npm run build` 和 `npm run verify`，将脚本头和成品一并提交审核。保留现有保护规则。
- 多人同时推送时，较新的运行可能取消旧任务。工作流只做常规推送，不会强制覆盖新提交。检查最新运行和 [GitHub 上的成品](https://raw.githubusercontent.com/archon111/BWatch-Lite/main/BWatch.js) 里的版本号。

## 遇到回归

记录首个失败步骤、提交、版本和脱敏后的期望值。保留当前工作区，在另一个干净副本检出上次通过的提交，按同一步骤比较。若要回到旧脚本，先备份当前脚本和配置，在临时浏览器配置里核对旧版能否读取现有设置。降级脚本不一定能逆转已保存的数据变化。不要为排查故障清空日常油猴存储。
