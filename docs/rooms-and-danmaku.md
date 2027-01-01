# 从界面症状追到直播间和弹幕代码

普通直播页只显示入口。[main.js](../src/main.js) 在导播页组装各模块，模块靠参数接收依赖。用编辑器跳转到定义，或在油猴脚本内搜索下表的函数名。修改源码后执行 `npm run build`、`npm test`。测试都使用合成数据，不需要登录。

## 练习一　滚动后列表为什么没有变长

1. 从 [renderFollowingTab](../src/ui/rooms/following.js) 的 `loadMore` 打断点。按钮和滚动观察器共用它。观察器的参照物是侧栏滚动容器，距底部 160 像素就能触发。
2. 在 [createFollowingPager](../src/rooms/following.js) 查看 `page`、`loading` 和 `hasMore`。[fetchFollowingPage](../src/api/rooms.js) 每次请求 10 条。接口明确返回 `has_more` 时优先用它，否则再看总页数。原始页为空就停止。
3. 第一页返回 A，第二页返回 A、B，只有 B 会追加。失败时保留页码，点重试仍取第二页。整页没有新增时停止自动翻页，如果还有后续页，仍可手动继续。退出后旧请求的结果会被丢弃。
4. 在 [分页测试](../tests/following.test.js) 修改模拟返回顺序，用 `node --test tests/following.test.js` 看断言。浏览器里的自动触发由 [离线回归](../tests/director_browser.py) 单独检查。
5. 若点击一次“关注开播”却发起两次首页请求，先看[子页入口](../src/ui/rooms/tabs.js)的 `bindRoomSubEvents`。顶部按钮由此处统一绑定，关注页保留卡片并更新顶部内容时无需再次绑定。

后台的“全部关注”提醒沿用原来的抽样范围，每轮只读关注第一页。收藏与正在观看的房间另走批量状态查询。要排查漏提醒，先区分这两条路径。

## 练习二　临时断流和真正下播

- 播放器报错后，[重连模块](../src/player/live/reconnect.js)的 `handleStreamDisconnectOrError` 先调用 [markInterrupted](../src/rooms/interruptions.js) 暂停发送，再查询状态。只有数字或字符串形式的 0 和 2 代表明确下播。空值、请求失败和不认识的状态不会据此移除房间。
- [轮询](../src/rooms/monitor.js) 记录请求发出时的实例。把同一房间关闭再打开，旧对象与新对象不相等，旧结果不能移除新实例。初次检查建立基线，后续才按变化通知。
- [补位](../src/rooms/interruptions.js) 依次检查主屏、锁定、同批下播、中断和可播放条件。入口提供 `isPlayable`，排除纯音频和未就绪画面。默认减少主屏数，开启补位后才挑选副屏。未开启自动退出时保留实例。
- 从 [观看列表](../src/rooms/watching.js) 移除房间会刷新聚合范围与聚焦，随后入口同步播放器、音频和弹幕连接。[收藏](../src/rooms/favorites.js) 单独管理本地设置。运行 `node --test tests/rooms.test.js` 可练习把副屏设为锁定，观察补位顺序。

## 练习三　同一条弹幕为什么出现两次

按顺序打断点。浏览器外可以直接运行 `node --test tests/socket.test.js tests/danmaku.test.js`。

| 入口 | 观察什么 |
| --- | --- |
| [连接](../src/danmaku/socket.js) | 同一真实房间的连接、心跳和重试是否已经回收 |
| [协议](../src/danmaku/protocol.js) | 一帧可能含多个包，压缩包解开后还要继续读包头 |
| [消息](../src/danmaku/messages.js) | 普通弹幕优先使用消息 ID，缺失时尝试 ct。房间、消息类型和 ID 共同区分重复消息。没有 ID 时保留 |
| [筛选](../src/danmaku/filter.js) | 当前房间、勾选集合、醒目留言筛选共同决定显示结果。历史列表和实时追加都用此处的谓词 |
| [自发标记](../src/danmaku/self.js) | 优先按用户判断，缺少信息时匹配 8 秒内一次同房同文记录 |

想加“隐藏某种消息”时，先在筛选测试构造一条应显示和一条应隐藏的消息，再改 `visibleMessages`。只改渲染前的规则，切回原筛选时历史仍然可用。

## 练习四　原目标失效时如何验证发送保护

在[发送测试](../tests/composer.test.js) 运行 `node --test tests/composer.test.js`。用数组代替真正的发送接口，观察数组内是否出现目标和文字。不要在真实直播间按发送键做验证。

发送目标默认跟随聚焦。旧配置没有 `dmFollow` 时，即使记着最早加入的房间，也会跟随当前聚焦。手动选定房间后会保持固定，选择「跟随聚焦」可以恢复跟随。

[草稿](../src/danmaku/composer.js) 在输入第一字时记住房间。切换聚焦后，草稿仍指向原房间。解析短号需要等待，等待结束时还要复查。原目标中断或移除时暂停发送，清空草稿后才能重新选择。没有草稿时，如果表情等待发送期间跟随目标切换，本次发送会取消。显示范围不决定发送目标。

## 其他接口与交接

- 请求错误查 [HTTP](../src/api/http.js)，导航缓存查 [navigation](../src/api/navigation.js)，直播搜索查 [search](../src/api/search.js)，清晰度和线路查 [stream](../src/api/stream.js)，主站视频与字幕查 [video](../src/api/video.js)，表情、勋章与提交查 [chat](../src/api/chat.js)。运行 `node --test tests/api.test.js`。
- 按[导航](../AGENTS.md)选一个问题，例如 `npm run context -- following`。使用 `npm run context -- following --check` 复查本地快照。快照只含选定片段，禁止补贴账号信息、真实弹幕、播放地址、网络请求或个人配置。
- 浏览器测试使用隔离页面，运行 `python tests/director_browser.py --browser chrome` 和 `python tests/director_browser.py --browser firefox`。它覆盖正式成品启动及模拟请求下的交互。网络与播放器已替换，不能凭此确认真实拉流、登录、弹幕服务器或油猴更新。
