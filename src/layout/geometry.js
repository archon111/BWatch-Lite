import { packSlots } from "./arrange.js";

//! src/layout/geometry.js · 舞台尺寸由调用者提供。网格与画布只在第一次使用时互相转换。
export function mainLayout(director) {
  return director.layoutByCount[director.mains.length] || { mode: "auto", lastRow: "stretch" };
}

export function directorBoxes(d, size) {
  const subs = d.order.filter(id => !d.mains.includes(id));
  const split = !d.mains.length ? 0 : subs.length ? d.ratio : 100;
  const auto = {
    ...packSlots(d.mains, size, 0, split, d.mode === "multi" ? mainLayout(d) : {}),
    ...packSlots(subs, size, split, 100 - split),
  };
  if (d.mode === "multi") return auto;
  const boxes = d[d.mode];
  if (!Object.keys(boxes).length) {
    const old = d.mode === "canvas" ? d.grid : d.canvas;
    if (d.order.every(id => old[id]) && d.mode === "canvas") return d.canvas = structuredClone(old);
    if (d.mode === "grid" && d.order.every(id => old[id])) {
      const sorted = [...d.order].sort((a,b) => old[a][1] - old[b][1] || old[a][0] - old[b][0]);
      return d.grid = packSlots(sorted, size);
    }
    return d[d.mode] = auto;
  }
  for (const id of d.order) {
    if (boxes[id]) continue;
    if (d.mode === "canvas") boxes[id] = auto[id];
    else {
      const box = Object.values(boxes).sort((a,b) => b[2]*b[3]-a[2]*a[3])[0];
      const [x,y,w,h] = box;
      if (w >= h) {
        box[2] /= 2;
        boxes[id] = [x+w/2,y,w/2,h];
      } else {
        box[3] /= 2;
        boxes[id] = [x,y+h/2,w,h/2];
      }
    }
  }
  return boxes;
}

export function canvasBox([x,y,w,h], dx, dy, resizing) {
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  return resizing ? [x, y, clamp(w+dx, 12, 100-x), clamp(h+dy, 12, 100-y)]
    : [clamp(x+dx, 0, 100-w), clamp(y+dy, 0, 100-h), w, h];
}

// 两侧共享边界。任一矩形不符合约束就放弃整次移动。
export function resizeGrid(d, before, id, dx, dy) {
  const next = structuredClone(before);
  for (const axis of [0,1]) {
    let edge = before[id][axis]+before[id][axis+2];
    if (edge >= 99.999) edge = before[id][axis];
    if (edge < 0.001) continue;
    const delta = Math.round((axis ? dy : dx)*2)/2;
    for (const key of d.order) {
      const r = next[key];
      if (Math.abs(r[axis]-edge)<0.001) {
        r[axis]+=delta;
        r[axis+2]-=delta;
      } else if (Math.abs(r[axis]+r[axis+2]-edge)<0.001) r[axis+2]+=delta;
      else continue;
      if (r[axis+2]<6 || d.locked.includes(key)) return null;
    }
  }
  return next;
}
