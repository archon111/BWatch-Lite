import { packSlots } from "./arrange.js";

//! src/layout/geometry.js · 舞台尺寸由调用者提供。网格与画布只在第一次使用时互相转换。
export function mainLayout(director) {
  return director.layoutByCount?.[director.mains.length] || { mode: "auto", lastRow: "stretch" };
}

// Multi-mode uses the same grid for the stage, its preview and ratio controls.
// Only the user's explicit preference is persisted. These calculations are pure.
export function ratioKey(d) {
  return d.mains.length + "/" + d.order.filter(id => !d.mains.includes(id)).length;
}

const clampNumber = (value, fallback, lo, hi) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= lo ? Math.min(hi,n) : fallback;
};
const cellGap = (w,h) => Math.min(6,Math.max(0,w)/2,Math.max(0,h)/2);
const fittedWidth = (w,h) => Math.min(w-cellGap(w,h),(h-cellGap(w,h))*16/9);

function mainWidths(ids, size, ratio, pref) {
  const boxes=packSlots(ids,size,0,ratio,pref);
  return ids.map(id=>{
    const [, ,w,h]=boxes[id];
    return fittedWidth(w*size.width/100,h*size.height/100);
  });
}

function subArrangement(ids, size, ratio, target) {
  if (!ids.length) return {columns:0, rows:0, width:0};
  const candidates = ids.map((_,index) => {
    const columns = index+1, rows = Math.ceil(ids.length/columns);
    return { columns, rows, width: fittedWidth(size.width/columns,
      size.height*(100-ratio)/100/rows) };
  });
  const best = Math.max(...candidates.map(x=>x.width));
  // Similar fitted sizes do not justify an additional row. Within a row count
  // select the largest fitted width, then more columns as the stable tie break.
  const threshold=best<target ? best-1e-6 : Math.max(target,best*0.95);
  return candidates.filter(x=>x.width>=threshold)
    .sort((a,b)=>a.rows-b.rows || b.width-a.width ||
      (a.columns*a.rows-b.columns*b.rows) || b.columns-a.columns)[0];
}

export function computeMultiLayout(d, size) {
  size = {width: Math.max(0.01, Number(size?.width) || 1280),
    height: Math.max(0.01, Number(size?.height) || 720)};
  const mains = d.mains || [], subs = (d.order || []).filter(id=>!mains.includes(id));
  const pref = mainLayout(d);
  const key = ratioKey(d), hasManual = Object.hasOwn(d.ratioByCount || {},key);
  const requestedRatio = hasManual ? clampNumber(d.ratioByCount[key],70,30,90) : null;
  const reference = requestedRatio ?? 70;
  const target = clampNumber(d.subTargetWidth,320,1,2560);
  let actualRatio = !mains.length ? 0 : !subs.length ? 100 : reference;
  if (mains.length && subs.length) {
    const originalWidths = mainWidths(mains,size,reference,pref);
    // Release blank space only; preserve the main picture itself within a
    // one-pixel rounding tolerance. Never lower an already satisfactory hand-set ratio.
    if (!hasManual || subArrangement(subs,size,reference,target).width < target) {
      for (let candidate=Math.floor(reference);candidate>=30;candidate--) {
        const widths=mainWidths(mains,size,candidate,pref);
        if (widths.some((w,i)=>w<originalWidths[i]-1)) continue;
        actualRatio=candidate;
        if (hasManual && subArrangement(subs,size,candidate,target).width>=target) break;
      }
    }
  }
  const sub = subArrangement(subs,size,actualRatio,target);
  const boxes = {
    ...packSlots(mains,size,0,actualRatio,pref),
    ...packSlots(subs,size,actualRatio,100-actualRatio,
      {mode:"custom",columns:sub.columns,lastRow:d.subLastRow || "center"}),
  };
  return {boxes,requestedRatio,actualRatio,subColumns:sub.columns,subRows:sub.rows,
    effectiveSubWidth:sub.width,targetWidth:target};
}

export function directorBoxes(d, size) {
  if (d.mode === "multi") return computeMultiLayout(d,size).boxes;
  const subs = d.order.filter(id => !d.mains.includes(id));
  const split = !d.mains.length ? 0 : subs.length ? d.ratio : 100;
  const auto = {
    ...packSlots(d.mains, size, 0, split, d.mode === "multi" ? mainLayout(d) : {}),
    ...packSlots(subs, size, split, 100 - split),
  };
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
