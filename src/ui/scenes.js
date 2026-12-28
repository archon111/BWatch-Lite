import { getVodCacheKey } from "../api/video.js";
import { MAX_WATCHING } from "../rooms/watching.js";
import { sceneFields, sceneStrategies, sceneKeys } from "../scenes/model.js";
import { createSceneSession } from "../scenes/session.js";
import { escapeHtml } from "./format.js";

//! src/ui/scenes.js · 冲突确认、场景编辑和管理。仅在确认后调用切换操作。
export function createScenePanel({
  state, model, onExit, saveState, showToast, getRoomDisplayName, renderSidebarContent,
}) {
  const sceneLibrary = state.scenes;
  const { scenePlan } = model;
  const { sceneById, sceneChanged, switchScene, storeScene, removeScene, saveChanges } =
    createSceneSession({ state, model, confirmScene, onExit, refreshScenes, showToast });

  function refreshScenes() {
    saveState();
    if (state.activeTab === "layout") renderSidebarContent();
  }

  function sceneDialog(title, body) {
    const dialog = document.createElement("dialog");
    dialog.className = "bw-scene-dialog";
    dialog.innerHTML = `<div class="bw-d-row"><b>${escapeHtml(title)}</b>
      <button type="button" class="bw-mini-btn" data-dismiss aria-label="关闭">✕</button></div>${body}`;
    document.body.appendChild(dialog);
    dialog.querySelector("[data-dismiss]").onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.addEventListener("click", e => e.stopPropagation());
    dialog.showModal();
    return dialog;
  }

  function confirmScene(data, strategy, apply) {
    const plan = scenePlan(data, strategy);
    const overflow = plan.ids.length > MAX_WATCHING;
    if (!overflow && !plan.conflict) return apply(plan);
    const videoName = vod => vod ? escapeHtml(vod.title || getVodCacheKey(vod)) + " · P" + (vod.page || 1) : "关闭视频";
    const dialog = sceneDialog("场景切换冲突", `
      ${overflow ? `<p>合并后共 ${plan.ids.length} 路直播，含纯音频。请选择最多 ${MAX_WATCHING} 路。</p>
        <div class="bw-scene-choices">${plan.ids.map((id, i) =>
          `<label><input type="checkbox" data-keep="${id}" ${i < MAX_WATCHING ? "checked" : ""}>
          ${plan.extra.includes(id) ? "当前" : "场景"} · ${escapeHtml(getRoomDisplayName(id))}</label>`).join("")}</div>` : ""}
      ${plan.conflict ? `<p>主站视频仅有一个播放位置，请选择要保留的内容。</p>
        <label><input type="radio" name="video" checked> 场景 · ${videoName(plan.video)}</label>
        <label><input type="radio" name="video" data-keep-video> 当前 · ${videoName(state.activeVod)}</label>` : ""}
      <div class="bw-d-row"><b data-count></b><button class="bw-mini-btn" data-cancel>取消</button>
        <button class="bw-primary-btn" data-confirm>确认切换</button></div>`);
    const selected = () => overflow ? [...dialog.querySelectorAll("[data-keep]:checked")].map(el => Number(el.dataset.keep)) : plan.ids;
    const ok = dialog.querySelector("[data-confirm]");
    dialog.onchange = () => {
      const n = selected().length;
      dialog.querySelector("[data-count]").textContent = "已选 " + n + " 路直播";
      ok.disabled = n > MAX_WATCHING;
    };
    dialog.onchange();
    dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
    ok.onclick = () => {
      if (scenePlan(data, strategy).signature !== plan.signature) {
        dialog.close();
        showToast("播放列表已变化，请重新选择场景", true);
        return;
      }
      plan.ids = selected();
      plan.keepVideo = !!dialog.querySelector("[data-keep-video]:checked");
      if (plan.keepVideo) plan.video = state.activeVod;
      dialog.close();
      apply(plan);
    };
  }

  function editScene(item = null, copy = false) {
    const fields = item?.fields || sceneKeys.slice(0, 2);
    const dialog = sceneDialog(item && !copy ? "编辑场景" : "新建场景", `
      <form>
        <label>场景名称 <input class="bw-input" name="label" required maxlength="32" autocomplete="off"
          placeholder="例如 比赛双视角" value="${escapeHtml(copy ? "" : item?.name)}"></label>
        <div class="bw-d-row">${["仅布局","观看场景","完整场景"].map((name,i) =>
          `<button type="button" class="bw-mini-btn" data-scope="${[2,5,8][i]}">${name}</button>`).join("")}</div>
        <div class="bw-scene-choices">${sceneKeys.map(key =>
          `<label><input type="checkbox" value="${key}" ${fields.includes(key) ? "checked" : ""}>${sceneFields[key]}</label>`).join("")}</div>
        <label data-strategy>场景外的直播间
          <select class="bw-select" name="strategy">${Object.entries(sceneStrategies).map(([key,label]) =>
            `<option value="${key}">${label}</option>`).join("")}</select>
        </label>
        <p class="bw-hint">${item && !copy ? "已勾选的原内容保持不变，新增项目取自当前播放。取消勾选会移除对应内容。" : "保存当前勾选的内容。"} 场景仅保存在本地，不保存弹幕草稿和发送目标。</p>
        <p role="alert"></p>
        <button class="bw-primary-btn" type="submit">${item && !copy ? "保存设置" : "保存场景"}</button>
      </form>`);
    const form = dialog.querySelector("form");
    const name = form.elements.label;
    const strategy = form.elements.strategy;
    strategy.value = item?.strategy || "listen";
    const checks = [...form.querySelectorAll('input[type="checkbox"]')];
    const selected = () => checks.filter(el => el.checked).map(el => el.value);
    const reflect = () => {
      const keys = selected();
      form.querySelector("[data-strategy]").hidden = !keys.includes("rooms");
      for (const btn of form.querySelectorAll("[data-scope]")) {
        btn.classList.toggle("active", keys.join() === sceneKeys.slice(0, Number(btn.dataset.scope)).join());
      }
    };
    form.onchange = reflect;
    form.querySelectorAll("[data-scope]").forEach(btn => {
      btn.onclick = () => {
        checks.forEach((el, i) => { el.checked = i < Number(btn.dataset.scope); });
        reflect();
      };
    });
    reflect();
    name.focus();
    form.onsubmit = e => {
      e.preventDefault();
      const label = name.value.trim();
      const keys = selected();
      const error = form.querySelector('[role="alert"]');
      if (!label || !keys.length) {
        error.textContent = "请填写名称并勾选至少一项";
        return;
      }
      const existing = copy ? null : item;
      if (sceneLibrary.some(s => s !== existing && s.name === label)) {
        error.textContent = "已有同名场景，请换一个名称";
        return;
      }
      storeScene(existing, copy, label, keys, strategy.value);
      dialog.close();
      refreshScenes();
      showToast("已保存场景 · " + label);
    };
  }

  function manageScenes() {
    const dialog = sceneDialog("管理场景", sceneLibrary.map((item, index) =>
      `<div class="bw-scene-item"><b>${escapeHtml(item.name)}</b>
        <span class="bw-hint">${item.fields.map(key => sceneFields[key]).join("、")}</span>
        <div class="bw-d-row">
          <button class="bw-mini-btn" data-edit="${index}">编辑名称和范围</button>
          <button class="bw-mini-btn danger" data-delete="${index}" ${state.sceneSession?.id === item.id ? "disabled" : ""}>删除</button>
          ${state.sceneSession?.id === item.id ? "请先退出当前场景再删除" : ""}
        </div></div>`).join(""));
    dialog.onclick = e => {
      const { edit, delete: remove } = e.target.dataset;
      if (edit !== undefined) {
        dialog.close();
        editScene(sceneLibrary[edit]);
      }
      if (remove !== undefined) {
        const item = sceneLibrary[remove];
        if (!item || state.sceneSession?.id === item.id || !window.confirm("删除场景「" + item.name + "」？")) return;
        removeScene(item);
        dialog.close();
        refreshScenes();
        if (sceneLibrary.length) manageScenes();
      }
    };
  }

  function renderScenes(container) {
    const session = state.sceneSession;
    const active = sceneById(session?.id);
    const previous = sceneById(session?.previous?.id);
    const bar = document.createElement("section");
    bar.className = "bw-scenes";
    bar.innerHTML = `<div class="bw-d-row"><b>观看场景</b>
        <button class="bw-mini-btn" data-scene="new">＋ 新建</button>
        ${sceneLibrary.length ? '<button class="bw-mini-btn" data-scene="manage">管理</button>' : ""}
      </div>
      ${sceneLibrary.length ? `<div class="bw-d-row">${sceneLibrary.map((item, i) =>
        `<button class="bw-mini-btn ${active === item ? "active" : ""}" data-use="${i}" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</button>`).join("")}</div>` : ""}
      ${active ? `<div class="bw-d-row"><b>${escapeHtml(active.name)} <span data-dirty></span></b>
        <button class="bw-mini-btn" data-scene="save">保存修改</button>
        <button class="bw-mini-btn" data-scene="copy">另存为</button>
        <button class="bw-mini-btn" data-scene="reset">重新应用</button></div>
        <div class="bw-d-row">
          ${previous ? `<button class="bw-mini-btn" data-scene="back" title="${escapeHtml(previous.name)}">返回上一场景</button>` : ""}
          <button class="bw-mini-btn" data-scene="exit" title="保留当前播放，恢复日常排列">退出场景</button>
          <button class="bw-mini-btn" data-scene="origin">恢复进入前状态</button>
        </div>` : ""}`;
    bar.onclick = e => {
      const { scene, use } = e.target.dataset;
      if (use !== undefined && sceneLibrary[use] !== active) switchScene("use", sceneLibrary[use]);
      if (scene === "new") editScene();
      if (scene === "manage") manageScenes();
      if (!active) return;
      if (scene === "save") {
        saveChanges(active);
        refreshScenes();
        showToast("已保存修改 · " + active.name);
      }
      if (scene === "copy") editScene(active, true);
      if (["reset", "exit", "back", "origin"].includes(scene)) switchScene(scene, active);
    };
    container.prepend(bar);
    updateSceneIndicator();
  }

  function updateSceneIndicator() {
    const el = document.querySelector(".bw-scenes [data-dirty]");
    const item = sceneById(state.sceneSession?.id);
    if (el && item) el.textContent = sceneChanged(item) ? "● 已修改" : "";
  }

  return { renderScenes, updateSceneIndicator };
}
