import { mixKey } from "./slots.js";
import { canvasBox, resizeGrid, computeMultiLayout, ratioKey } from "./geometry.js";

//! src/layout/stage.js · 舞台尺寸、指针拖动和 DOM 定位，画面和缩略图共用 placeSlot。
export function stageSize() {
  const stage = document.getElementById("bw-grid");
  return { width: stage?.clientWidth || 1280, height: stage?.clientHeight || 720 };
}

export function placeSlot(el, [x,y,w,h], size = null, scale = 1) {
  const gap = (size ? Math.min(6,w*size.width/200,h*size.height/200) : 6)*scale;
  el.style.left = `calc(${x}% + ${gap/2}px)`;
  el.style.top = `calc(${y}% + ${gap/2}px)`;
  el.style.width = `calc(${w}% - ${gap}px)`;
  el.style.height = `calc(${h}% - ${gap}px)`;
}

export function paintLayoutPreview(map, boxes, size) {
  if (!map) return;
  map.style.aspectRatio = `${size.width} / ${size.height}`;
  map.style.marginInline="auto";
  map.style.width = `min(100%, ${Math.max(1,260*size.width/size.height)}px)`;
  const scale = map.clientWidth/(size.width||1);
  for (const thumb of map.querySelectorAll("[data-thumb]")) {
    const box=boxes[mixKey(thumb.dataset.thumb)];
    if (box) placeSlot(thumb,box,size,scale);
  }
}

export function setRequestedRatio(d, value) {
  if (!d.mains.length || d.order.length===d.mains.length) return;
  const ratio=Math.max(30,Math.min(90,Math.round(value)));
  if (!Number.isFinite(ratio)) return;
  (d.ratioByCount ||= {})[ratioKey(d)]=ratio;
  d.ratio=ratio; // compatibility for old snapshots; the active map is authoritative
}

export function trackPointer(e, move, finish) {
  e.preventDefault();
  e.stopPropagation();
  const end = ev => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    finish(ev);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

export function createStage({ director, focus, controls, directorBoxes, updateLayoutPicker }) {
  const { refreshDirector, swapSlots } = controls;

  function dragSlot(e, id, resizing = false) {
    const d = director;
    if (e.button || focus.zoomSlot || d.locked.includes(id) || e.target.closest("button,select,input")) return;
    const stage = document.getElementById("bw-grid");
    const rect = stage.getBoundingClientRect();
    const before = structuredClone(directorBoxes());
    focus.canvasFront = id;
    trackPointer(e, ev => {
      const dx = (ev.clientX - e.clientX)*100/rect.width;
      const dy = (ev.clientY - e.clientY)*100/rect.height;
      if (d.mode === "canvas") {
        d.canvas[id] = canvasBox(before[id], dx, dy, resizing);
      } else if (resizing && d.mode === "grid") {
        const next = resizeGrid(d, before, id, dx, dy);
        if (!next) return;
        d.grid = next;
      } else return;
      paintDirector(stage);
    }, ev => {
      if (!resizing && d.mode !== "canvas" && ev.type === "pointerup") {
        const dest = document.elementFromPoint(ev.clientX,ev.clientY)?.closest("[data-stage-slot]");
        if (dest) swapSlots(id, mixKey(dest.dataset.stageSlot));
      } else refreshDirector();
    });
  }

  function paintDirector(stage) {
    if (!stage?.clientWidth || !stage.clientHeight) return;
    const d = director, size=stageSize();
    const layout=d.mode==="multi" ? computeMultiLayout(d,size) : null;
    const boxes=layout?.boxes || directorBoxes();
    const subs = d.order.filter(id => !d.mains.includes(id));
    for (const tile of stage.querySelectorAll("[data-stage-slot]")) {
      const id = mixKey(tile.dataset.stageSlot);
      tile.hidden = !!focus.zoomSlot && focus.zoomSlot !== id;
      tile.style.zIndex = d.mode === "canvas" && focus.canvasFront === id ? 3 : 1;
      const box=focus.zoomSlot ? [0,0,100,100] : boxes[id];
      if (box) placeSlot(tile,box,layout ? size : null);
    }
    const divider = stage.querySelector(".bw-divider");
    if (divider) {
      divider.hidden = !!focus.zoomSlot || !layout || !d.mains.length || !subs.length;
      divider.style.top = (layout?.actualRatio ?? d.ratio) + "%";
    }
    if (layout) {
      updateLayoutPicker(layout);
      paintLayoutPreview(document.querySelector(".bw-map"),boxes,size);
    }
  }

  function setupDirector(stage, ids) {
    const d = director;
    stage.classList.toggle("bw-directed", !!d.mode && ids.length > 0);
    let divider = stage.querySelector(".bw-divider");
    if (!d.mode || !ids.length) {
      divider?.remove();
      focus.zoomSlot = null;
      return;
    }
    if (!divider) {
      divider = document.createElement("div");
      divider.className = "bw-divider";
      divider.onpointerdown = e => {
        const rect = stage.getBoundingClientRect();
        trackPointer(e, ev => {
          setRequestedRatio(d,(ev.clientY-rect.top)*100/rect.height);
          paintDirector(stage);
        }, refreshDirector);
      };
      stage.append(divider);
    }
    paintDirector(stage);
  }

  function bindSlot(tile, id) {
    const d = director;
    if (!tile.dataset.stageSlot) {
      tile.dataset.stageSlot = id;
      tile.addEventListener("click", () => { focus.audioFocus = id; });
      tile.addEventListener("dblclick", e => {
        if (!d.mode || e.target.closest("input,button,select,a")) return;
        focus.zoomSlot = focus.zoomSlot === id ? null : id;
        refreshDirector();
      });
      const top = tile.querySelector(".bw-tile-top");
      if (top) top.onpointerdown = e => { if (d.mode) dragSlot(e,id); };
    }
    tile.querySelector(".bw-size")?.remove();
    if (!d.mode) {
      tile.hidden = false;
      for (const key of ["left","top","width","height","zIndex"]) tile.style[key] = "";
    } else if (d.mode !== "multi" && !focus.zoomSlot && !d.locked.includes(id)) {
      const grip = document.createElement("div");
      grip.className = "bw-size";
      grip.onpointerdown = e => dragSlot(e,id,true);
      tile.append(grip);
    }
  }

  return { paintDirector, setupDirector, bindSlot };
}
