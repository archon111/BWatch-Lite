// 任务导航与聊天快照共用这份索引。只登记明确允许分享的源码、测试和片段。
// block 定位固定缩进的代码块，缩进变化时校验会提醒更新位置。
export const modules = {
  config: {
    title: "默认配置和旧版导播迁移",
    guide: "入口传入保存值和预设。收藏合并由 normalizeSavedRooms 负责，此快照不含收藏处理和房间资料。",
    tests: "node --test tests/config.test.js",
    parts: [
      { file: "src/config.js", block: "function defaults(" },
      { file: "src/config.js", block: "function isRecord(" },
      { file: "src/config.js", block: "function migrateLayouts(" },
      { file: "src/config.js", block: "export function createState(" },
      { file: "tests/config.test.js", block: "function checkLayoutMigration(" },
    ],
  },
  storage: {
    title: "脚本配置读写与延迟保存",
    guide: "入口注入 GM_getValue、GM_setValue 和保存成功回调，pagehide 时调用 flush。仅含源码与模拟测试。",
    tests: "node --test tests/storage.test.js",
    parts: [
      { file: "src/storage.js", symbols: ["export function createSettingsStore("] },
      { file: "src/main.js", block: "  function saveState(" },
      { file: "tests/storage.test.js", symbols: ["assert.throws(() => store.flush()"] },
      { file: "src/timers.js", block: "export function createTimers(" },
    ],
  },
  "vod-storage": {
    title: "主站进度和最近播放",
    guide: "localStorage 按分集记进度，按合集记历史。资料只取源码与模拟测试，不查询浏览器。",
    tests: "node --test tests/vod-storage.test.js",
    parts: [
      { file: "src/vod-storage.js", symbols: ["export function createVodStorage("] },
      { file: "tests/vod-storage.test.js", symbols: ["function library("] },
    ],
  },
  timers: {
    title: "任务替换、销毁和状态轮询",
    guide: "页面、直播间、断流记录各有独立任务表。业务层负责在异步操作结束时核对实例是否仍有效。",
    tests: "node --test tests/timers.test.js",
    parts: [
      { file: "src/timers.js", symbols: ["export function createTimers(", "export function restartMonitor("] },
      { file: "src/main.js", block: "  function startLiveMonitorLoop(" },
      { file: "src/main.js", block: "  function syncMixTimer(" },
      { file: "tests/timers.test.js", symbols: ["timers.wait(\"ws\""] },
      { file: "tests/clock.js", symbols: ["export function fakeClock("], optional: true },
    ],
  },
  layout: {
    title: "主屏排列和末行对齐",
    guide: "data-align → setMainLayout → mainLayout → packSlots → placeSlot。坐标以整个舞台的百分比表示。",
    tests: "node --test tests/layout.test.js",
    parts: [
      { file: "src/layout/arrange.js", symbols: ["export function layoutColumns(", "export function packSlots("] },
      { file: "src/main.js", block: "  function mainLayout(" },
      { file: "src/main.js", block: "  function stageSize(" },
      { file: "src/main.js", block: "  function updateLayoutPicker(", symbols: ["data-align="] },
      { file: "src/main.js", block: "      if (e.target.dataset.align) {" },
      { file: "src/main.js", block: "  function setMainLayout(" },
      { file: "src/main.js", block: "  function placeSlot(" },
      { file: "tests/layout.test.js", symbols: ["assert.deepEqual(boxes.vod"] },
      { file: "src/main.js", block: "  function directorBoxes(", optional: true },
    ],
  },
};
