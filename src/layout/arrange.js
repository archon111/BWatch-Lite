//! src/layout/arrange.js · 只计算画面坐标，不读写 DOM。舞台宽高为像素，区域和结果均为百分比。

/**
 * @param {number} count 当前区域内的画面数
 * @param {{width: number, height: number}} stage 舞台的像素尺寸
 * @param {number} height 当前区域占舞台高度的百分比
 * @param {{mode?: string, columns?: number}} pref 当前路数的排列偏好
 */
export function layoutColumns(count, stage, height = 100, pref = {}) {
  if (count < 2) return count;
  if (pref.mode === "horizontal") return count;
  if (pref.mode === "vertical") return 1;
  if (pref.mode === "custom" && Number.isInteger(pref.columns)) {
    return Math.min(count, Math.max(1, pref.columns));
  }

  //! 在当前区域寻找最大 16:9 画面。得分相同时保留较多列，避免双屏方向变化。
  const available = stage.height * height / 100;
  let columns = 1, best = 0;
  for (let n = 1; n <= count; n++) {
    const score = Math.min(stage.width / n, available / Math.ceil(count / n) * 16 / 9);
    if (score >= best) {
      best = score;
      columns = n;
    }
  }
  return columns;
}

/**
 * 输出按画面 ID 索引的 [左, 上, 宽, 高]，以整个舞台为参照。
 * top 和 height 限定主屏或副屏区。预览和实际渲染共用此函数。
 */
export function packSlots(ids, stage, top = 0, height = 100, pref = {}) {
  if (!ids.length) return {};
  const columns = layoutColumns(ids.length, stage, height, pref);
  const rows = Math.ceil(ids.length / columns);
  return Object.fromEntries(ids.map((id, index) => {
    const row = Math.floor(index / columns);
    const cells = Math.min(columns, ids.length - row * columns);
    //! 末行铺满时按实际画面数分宽。等大居中时把剩余宽度平分给两侧。
    const width = 100 / (["left", "center"].includes(pref.lastRow) ? columns : cells);
    const offset = pref.lastRow === "center" ? (columns - cells) * width / 2 : 0;
    return [id, [offset + index % columns * width, top + row * height / rows, width, height / rows]];
  }));
}
