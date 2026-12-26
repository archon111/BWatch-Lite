import { mixKey } from "./slots.js";
import { canvasBox, resizeGrid } from "./geometry.js";

//! src/layout/stage.js · 舞台尺寸、指针拖动和 DOM 定位，画面和缩略图共用 placeSlot。
export function stageSize() {
  const stage = document.getElementById("bw-grid");
  return { width: stage?.clientWidth || 1280, height: stage?.clientHeight || 720 };
}

export function placeSlot(el, [x,y,w,h]) {
  el.style.left = `calc(${x}% + 3px)`;
  el.style.top = `calc(${y}% + 3px)`;
  el.style.width = `calc(${w}% - 6px)`;
  el.style.height = `calc(${h}% - 6px)`;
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
    const d = director;
    const boxes = directorBoxes();
    const subs = d.order.filter(id => !d.mains.includes(id));
    const strip = stage.querySelector(".bw-strip");
    const scrolling = d.mode === "multi" && d.mains.length && d.scroll && !focus.zoomSlot && subs.length;
    if (strip) {
      strip.hidden = !scrolling;
      strip.firstChild.style.width = Math.max(100, subs.length*32) + "%";
    }
    for (const tile of stage.querySelectorAll("[data-stage-slot]")) {
      const id = mixKey(tile.dataset.stageSlot);
      const pos = subs.indexOf(id);
      tile.hidden = !!focus.zoomSlot && focus.zoomSlot !== id;
      tile.style.zIndex = d.mode === "canvas" && focus.canvasFront === id ? 3 : 1;
      if (scrolling && pos >= 0) {
        const width = Math.max(stage.clientWidth/subs.length, stage.clientWidth*0.32);
        placeSlot(tile, [(pos*width-strip.scrollLeft)*100/(stage.clientWidth||1),d.ratio,
          100*Math.max(1/subs.length,0.32),100-d.ratio-100*16/(stage.clientHeight||1)]);
      } else placeSlot(tile, focus.zoomSlot ? [0,0,100,100] : boxes[id]);
    }
    const divider = stage.querySelector(".bw-divider");
    divider.hidden = focus.zoomSlot || d.mode !== "multi" || !d.mains.length || !subs.length;
    divider.style.top = d.ratio + "%";
    if (d.mode === "multi") {
      updateLayoutPicker();
      for (const thumb of document.querySelectorAll(".bw-map [data-thumb]")) {
        const box = boxes[mixKey(thumb.dataset.thumb)];
        if (box) placeSlot(thumb, box);
      }
    }
  }

  function setupDirector(stage, ids) {
    const d = director;
    stage.classList.toggle("bw-directed", !!d.mode && ids.length > 0);
    let divider = stage.querySelector(".bw-divider");
    if (!d.mode || !ids.length) {
      divider?.remove();
      stage.querySelector(".bw-strip")?.remove();
      focus.zoomSlot = null;
      return;
    }
    if (!divider) {
      divider = document.createElement("div");
      divider.className = "bw-divider";
      divider.onpointerdown = e => {
        const rect = stage.getBoundingClientRect();
        trackPointer(e, ev => {
          d.ratio = Math.max(30, Math.min(90, Math.round((ev.clientY-rect.top)*100/rect.height)));
          paintDirector(stage);
        }, refreshDirector);
      };
      const strip = document.createElement("div");
      strip.className = "bw-strip";
      strip.append(document.createElement("div"));
      strip.onscroll = () => { if (d.mode && strip.isConnected) paintDirector(stage); };
      stage.append(divider, strip);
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
