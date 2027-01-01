import { layoutColumns, packSlots } from "../layout/arrange.js";
import { mainLayout, computeMultiLayout, ratioKey } from "../layout/geometry.js";
import { placeSlot, stageSize, trackPointer, paintLayoutPreview, setRequestedRatio } from "../layout/stage.js";
import { mixKey, VOD_SLOT_ID } from "../layout/slots.js";
import { escapeHtml } from "./format.js";

//! src/ui/director.js · 排列选择器、缩略图与导播操作面板。
export function createDirectorPanel({
  state, focus, controls, directorBoxes, paintDirector, saveState, showToast,
  getVisibleStageItems, getRoomDisplayName, interruptions, scheduleReplacement,
}) {
  const director = state.director;
  const { mainSelected, syncVisible, refreshDirector, toggleMain, swapSlots } = controls;

  // 面板和舞台使用同一套坐标；拖动分隔线时只在有效列数改变后更新控件。
  function updateLayoutPicker(layout = computeMultiLayout(director,stageSize())) {
    const picker = document.getElementById("bw-layout-picker");
    if (!picker || director.mode !== "multi") return;
    const ids = director.mains;
    const count = ids.length;
    const subs = director.order.length - count;
    const height = layout.actualRatio;
    const panel=picker.closest(".bw-director");
    const slider=panel.querySelector("[data-main-ratio]");
    if (slider) {
      slider.value=layout.requestedRatio ?? layout.actualRatio;
      const actual=layout.actualRatio.toFixed(0)+"%";
      panel.querySelector("[data-ratio-text]").textContent = layout.requestedRatio===null ? "智能 "+actual :
        layout.requestedRatio+"%"+(layout.requestedRatio===layout.actualRatio ? "" : " · 实际 "+actual);
      panel.querySelector('[data-do="ratio-auto"]').disabled=layout.requestedRatio===null;
    }
    const subInfo=panel.querySelector("[data-sub-info]");
    if (subInfo) subInfo.textContent = layout.subRows+" 行 × "+layout.subColumns+" 列 · 约 "+
      Math.round(layout.effectiveSubWidth)+" px"+(layout.effectiveSubWidth<layout.targetWidth ? "（空间受限）" : "");
    for (const btn of panel.querySelectorAll("[data-sub-align]"))
      btn.classList.toggle("active",btn.dataset.subAlign===director.subLastRow);
    const pref = mainLayout(director);
    const size = stageSize();
    const autoCols = layoutColumns(count, size, height);
    const cols = layoutColumns(count, size, height, pref);
    const key = [count, subs, autoCols, cols, pref.mode, pref.lastRow].join("/");
    if (picker.dataset.layout === key) return;
    picker.dataset.layout = key;
    const summary = `<div class="bw-d-row"><b>主屏排列</b><span>主屏 ${count} · 副屏 ${subs}</span></div>`;
    if (!count) {
      picker.innerHTML = summary + (subs ? '<div class="bw-hint">当前仅有副屏，可选择画面设为主屏</div>' : "");
      return;
    }
    const choices = [["auto", "自动", autoCols], ["horizontal", count === 2 ? "左右" : "横排", count],
      ["vertical", count === 2 ? "上下" : "竖排", 1]];
    for (let n = 2; n < count && n <= 4; n++) choices.push(["custom", n + " 列", n]);
    if (pref.mode === "custom" && cols > 4 && cols < count) choices.push(["custom", cols + " 列", cols]);
    const cards = choices.map(([mode, label, columns]) => {
      const selected = mode === pref.mode && columns === cols;
      const boxes = packSlots(ids, size, 0, 100, { mode: "custom", columns, lastRow: pref.lastRow });
      const cells = Object.values(boxes).map(([x,y,w,h]) =>
        `<i style="left:${x}%;top:${y}%;width:${w}%;height:${h}%"></i>`).join("");
      return `<button type="button" data-arrange="${mode}" data-cols="${columns}" aria-pressed="${selected}" ${count < 2 ? "disabled" : ""}>
        <span aria-hidden="true">${cells}</span>${label}</button>`;
    }).join("");
    const options = ids.map((_,i) =>
      `<option value="${i+1}" ${cols === i+1 ? "selected" : ""}>${i+1} 列</option>`).join("");
    const align = [["stretch","自动铺满"],["center","等大居中"],["left","等大靠左"]].map(([value,label]) =>
      `<button type="button" class="bw-mini-btn ${pref.lastRow === value ? "active" : ""}" data-align="${value}">${label}</button>`).join("");
    picker.innerHTML = summary + `<div class="bw-arrangements">${cards}</div>` +
      (count === 1 ? '<div class="bw-hint">将另一画面设为主屏即可选择排列</div>' :
        `<label class="bw-d-row">每行列数 <select class="bw-select sm" data-columns>${options}</select>
          <span>${Math.ceil(count / cols)} 行 × ${cols} 列</span></label>
         ${count % cols ? `<div class="bw-d-row">末行 ${align}</div>` : ""}`);
  }

  function setMainLayout(mode, columns, lastRow = mainLayout(director).lastRow) {
    const count = director.mains.length;
    if (director.mode !== "multi" || count < 2) return;
    if (mode === "custom" && columns === 1) mode = "vertical";
    if (mode === "custom" && columns === count) mode = "horizontal";
    director.layoutByCount[count] = { mode, lastRow, columns: mode === "custom" ? columns : undefined };
    saveState();
    paintDirector(document.getElementById("bw-grid"));
  }

  function renderDirector(container) {
    const d = director;
    if (d.mode) syncVisible(getVisibleStageItems());
    const panel = document.createElement("section");
    panel.className = "bw-director";
    container.prepend(panel);
    const names = { multi:"多主屏", grid:"网格", canvas:"自由画布" };
    const label = id => escapeHtml(id === VOD_SLOT_ID ? state.activeVod?.title || "主站视频" : getRoomDisplayName(id));
    const button = (text, key, active=false) => `<button class="bw-mini-btn ${active?"active":""}" data-do="${key}">${text}</button>`;
    panel.innerHTML = `<div class="bw-d-row"><b>导播控制台</b>${d.mode ? button("退出导播","exit") : ""}</div>
      <div class="bw-d-row">${Object.entries(names).map(([key,text])=>button(text,key,d.mode===key)).join("")}</div>`;
    if (d.mode) {
      const size=stageSize(), layout=d.mode==="multi" ? computeMultiLayout(d,size) : null;
      const boxes = layout?.boxes || directorBoxes();
      if (d.mode === "multi") panel.innerHTML += '<div id="bw-layout-picker"></div>';
      panel.innerHTML += `<div class="bw-map">${d.order.map(id => `<button data-thumb="${id}" class="${mainSelected(id)?"major":""}" title="${label(id)}">${d.locked.includes(id)?"🔒":mainSelected(id)?"★ ":""}${label(id)}</button>`).join("")}</div>
        <div class="bw-hint">拖动或依次点击两个缩略图换位${d.mode==="multi" ? "" : " · 拖动画面右下角调整大小"}</div>
        ${state.sceneSession ? "" : `<div class="bw-d-row">${button("保存布局","save")}${state.savedDirector ? button("恢复布局","load") : ""}</div>`}
        ${layout && d.mains.length && d.order.length > d.mains.length ? `<label class="bw-d-row">主屏 <output data-ratio-text></output><input data-main-ratio type="range" min="30" max="90" value="${layout.requestedRatio ?? layout.actualRatio}"></label><div class="bw-d-row">${button("恢复自动","ratio-auto")}${d.legacyRatio != null ? button("应用旧比例 "+d.legacyRatio+"%","ratio-legacy") : ""}</div>` : ""}
        ${layout && d.order.length>d.mains.length ? `<label class="bw-d-row">副屏目标宽度 <input data-sub-target type="number" min="1" max="2560" value="${d.subTargetWidth}" style="width:72px"> px</label><div class="bw-hint" data-sub-info></div><div class="bw-d-row">副屏末行 ${[["center","等大居中"],["left","等大靠左"],["stretch","自动铺满"]].map(([value,label])=>`<button class="bw-mini-btn" data-sub-align="${value}">${label}</button>`).join("")}</div>` : ""}
        ${layout ? "" : button("重新排列","pack")}
        <div class="bw-d-row">断流<select class="bw-select sm" data-policy>
          <option value="hold">原位重连</option><option value="wait">超时补位</option><option value="now">立即补位</option></select>
          ${d.failover==="wait" ? `<input type="number" min="1" max="3600" value="${d.seconds}" style="width:55px"> 秒` : ""}</div>
        ${focus.zoomSlot ? button("恢复全部画面","restore") : ""}
        ${d.order.length ? "" : "添加直播间或主站视频后可调度画面"}
        ${[...d.mains,...d.order.filter(id=>!mainSelected(id))].map(id => `
          <div class="bw-d-room" data-room-key="${id}">
            <span>${mainSelected(id)?"★ "+(d.mains.indexOf(id)+1):"副"} · ${label(id)}</span>
            <div class="bw-d-row">${button(mainSelected(id)?"移至副屏":"设为主屏","main",mainSelected(id))}
            ${button(d.locked.includes(id)?"解锁":"锁定","lock")}
            ${button(id===focus.zoomSlot?"恢复":"放大","zoom")}
            <select class="bw-select sm" aria-label="交换画面"><option value="">换位</option>
            ${d.order.filter(x=>x!==id).map(x=>`<option value="${x}">${label(x)}</option>`).join("")}</select></div>
          </div>`).join("")}`;
      if (layout) {
        updateLayoutPicker(layout);
        paintLayoutPreview(panel.querySelector(".bw-map"),boxes,size);
      }
      let start;
      for (const thumb of panel.querySelectorAll("[data-thumb]")) {
        const id = mixKey(thumb.dataset.thumb);
        if (!layout) placeSlot(thumb, boxes[id]);
        thumb.onpointerdown = e => trackPointer(e, () => {}, ev => {
          const dest = document.elementFromPoint(ev.clientX,ev.clientY)?.closest("[data-thumb]");
          if (dest && ev.type==="pointerup" && dest!==thumb) swapSlots(id,mixKey(dest.dataset.thumb));
        });
        thumb.onclick = () => {
          if (start && start !== id) return swapSlots(start,id);
          start = start ? null : id;
          thumb.classList.toggle("picked",!!start);
        };
      }
      const slider = panel.querySelector("[data-main-ratio]");
      if (slider) {
        slider.oninput = () => {
          setRequestedRatio(d,Number(slider.value));
          paintDirector(document.getElementById("bw-grid"));
        };
        slider.onchange = refreshDirector;
      }
      panel.querySelector("[data-policy]").value = d.failover;
      panel.onchange = e => {
        if (e.target.matches("[data-sub-target]")) {
          const value=Number(e.target.value);
          d.subTargetWidth=Number.isFinite(value)&&value>=1&&value<=2560 ? Math.round(value) : 320;
          e.target.value=d.subTargetWidth;
          saveState();
          paintDirector(document.getElementById("bw-grid"));
          return;
        }
        if (e.target.matches("[data-columns]")) return setMainLayout("custom", Number(e.target.value));
        if (e.target.closest("[data-room-key]")) return swapSlots(mixKey(e.target.closest("[data-room-key]").dataset.roomKey),mixKey(e.target.value));
        if (e.target.matches("[data-policy]")) d.failover = e.target.value;
        else if (e.target.type==="number") d.seconds = Math.min(3600,Math.max(1,Number(e.target.value)));
        else return;
        for (const [id,entry] of interruptions) scheduleReplacement(id,entry);
        refreshDirector();
      };
    }
    panel.onclick = e => {
      const choice = e.target.closest("[data-arrange]");
      if (choice) return setMainLayout(choice.dataset.arrange, Number(choice.dataset.cols));
      if (e.target.dataset.subAlign) {
        d.subLastRow=e.target.dataset.subAlign;
        saveState();
        paintDirector(document.getElementById("bw-grid"));
        return;
      }
      if (e.target.dataset.align) {
        const pref = mainLayout(director);
        return setMainLayout(pref.mode, pref.columns, e.target.dataset.align);
      }
      const action = e.target.dataset.do;
      if (!action) return;
      if (action==="ratio-auto" || action==="ratio-legacy") {
        if (action==="ratio-auto") delete d.ratioByCount[ratioKey(d)];
        else if (d.legacyRatio != null) {
          setRequestedRatio(d,d.legacyRatio);
          d.legacyRatio=null;
        }
        refreshDirector();
        return;
      }
      if (action==="save") {
        state.savedDirector = structuredClone(d);
        showToast("已保存当前布局");
      }
      if (action==="load") {
        const saved = structuredClone(state.savedDirector);
        const count = saved.mains.length;
        const prefs = d.layoutByCount;
        if (saved.mode === "multi" && count > 1) {
          prefs[count] = saved.layoutByCount[count] || { mode: "auto", lastRow: "stretch" };
        }
        Object.assign(d, { subsOnly: false }, saved, { layoutByCount: prefs });
      }
      const id = mixKey(e.target.closest("[data-room-key]")?.dataset.roomKey);
      focus.zoomSlot = action==="zoom" && focus.zoomSlot!==id ? id : null;
      if (names[action]) d.mode = action;
      if (action==="exit") d.mode = "";
      if (action==="main") return toggleMain(id);
      if (action==="lock") {
        d.locked = d.locked.includes(id) ? d.locked.filter(x=>x!==id) : [...d.locked,id];
        if (interruptions.has(id)) scheduleReplacement(id,interruptions.get(id));
      }
      if (action==="pack") d[d.mode] = packSlots(d.order, stageSize());
      refreshDirector();
    };
  }

  return { renderDirector, updateLayoutPicker };
}
