// 任务导航与聊天快照共用这份索引。只登记明确允许分享的源码、测试和片段。
// block 定位固定缩进的代码块，缩进变化时校验会提醒更新位置。
export const modules = {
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
