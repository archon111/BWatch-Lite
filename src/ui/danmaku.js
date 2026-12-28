import { escapeHtml, formatStickerUrl } from "./format.js";

//! src/ui/danmaku.js · 弹幕历史、实时批量渲染、聚合选择与输入区。
export function createDanmakuPanel({
  state, focus, saveState, showToast, getRoomDisplayName, danmakuHistory,
  filter, tracker, composer, popups,
}) {
  const { getDmAggregateRoomSet, visibleMessages } = filter;
  const { isSelfDanmakuItem, recordSelfDanmaku } = tracker;
  const { draft, canSendTo, getDmSendRoomId, updateDraft, sendLiveDanmaku } = composer;
  const { openComposerPopup, renderEmoticonPopupContent } = popups;
  let pendingDmBatch = [];
  let dmRafScheduled = false;

  function renderDanmuItemHtml(item) {
    if (item.type === "sc") {
      return `
        <div class="bw-dm-sc" style="border-left-color:${escapeHtml(item.bgColor || "#3b82f6")};">
          <div class="bw-dm-sc-head">
            <span>${escapeHtml(item.uname)} · ¥${item.price}</span>
            <span class="bw-dm-room-tag">${escapeHtml(item.roomLabel)}</span>
          </div>
          <div class="bw-dm-sc-body">${escapeHtml(item.text)}</div>
        </div>
      `;
    }
    const medalHtml = item.medal
      ? `<span class="bw-dm-medal">${escapeHtml(item.medal.name)} ${item.medal.level}</span>`
      : "";
    const stickerHtml = item.stickerUrl
      ? `<img class="bw-dm-sticker" src="${formatStickerUrl(item.stickerUrl)}" alt="${escapeHtml(item.text)}" loading="lazy" />`
      : `<span class="bw-dm-text">${escapeHtml(item.text)}</span>`;
    const roomTag =
      state.dmScope === "all"
        ? `<span class="bw-dm-room-tag">[${escapeHtml(item.roomLabel)}]</span>`
        : "";
    const selfCls = isSelfDanmakuItem(item) ? " is-self" : "";

    return `
      <div class="bw-dm-row${selfCls}">
        ${roomTag}${medalHtml}<span class="bw-dm-user">${escapeHtml(item.uname)}:</span>${stickerHtml}
      </div>
    `;
  }

  function syncComposer() {
    const sel = document.getElementById("bw-dm-send-room-select");
    if (!sel) return;
    const id = getDmSendRoomId();
    const valid = canSendTo(id);
    const locked = !!draft.text;
    const label = id ? getRoomDisplayName(id) + " (" + id + ")" : "未选择";
    sel.replaceChildren(new Option("跟随聚焦", "follow"));
    for (const rid of state.watchingIds) sel.add(new Option(getRoomDisplayName(rid) + " (" + rid + ")", rid));
    if (locked || !valid || state.dmFollow) {
      sel.add(new Option((!valid ? "暂停 · " : locked ? "草稿锁定 · " : "跟随 · ") + label, "current"));
      sel.value = "current";
    } else sel.value = String(id);
    sel.disabled = locked;
    sel.title = valid ? "发送至 " + label : "原目标不可用，保留草稿。清空后可重新选房";
    document.getElementById("bw-dm-send").disabled = draft.busy || !valid;
  }

  function enqueueDanmuRender(item) {
    if (state.activeTab !== "danmaku") return;
    pendingDmBatch.push(item);
    if (dmRafScheduled) return;
    dmRafScheduled = true;

    requestAnimationFrame(() => {
      dmRafScheduled = false;
      const listEl = document.getElementById("bw-dm-list");
      if (!listEl) {
        pendingDmBatch = [];
        return;
      }

      const visible = visibleMessages();
      const isNearBottom =
        listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 64;

      const fragHtml = [];
      for (const dm of pendingDmBatch) {
        if (visible(dm)) fragHtml.push(renderDanmuItemHtml(dm));
      }
      pendingDmBatch = [];

      if (fragHtml.length > 0) {
        listEl.insertAdjacentHTML("beforeend", fragHtml.join(""));
        while (listEl.children.length > 150) {
          listEl.removeChild(listEl.firstElementChild);
        }
        if (isNearBottom) {
          listEl.scrollTop = listEl.scrollHeight;
        }
      }
    });
  }

  function renderDanmakuHeaderOnly() {
    const fallbackMain = Number(state.mainRoomId) || state.watchingIds[0] || 0;
    const targetRid = Number(state.focusedRoomId || fallbackMain);

    const sel = document.getElementById("bw-dm-room-select");
    if (sel) {
      sel.innerHTML =
        state.watchingIds
          .map((id) => {
            const label = `${getRoomDisplayName(id)} (${id})`;
            return `<option value="${id}" ${Number(id) === targetRid ? "selected" : ""}>${escapeHtml(label)}</option>`;
          })
          .join("") || `<option value="">未选择直播间</option>`;
    }

    const aggBtn = document.getElementById("bw-dm-agg-btn");
    if (aggBtn) {
      const watchingCount = state.watchingIds.length;
      const selectedCount = getDmAggregateRoomSet().size;
      aggBtn.textContent =
        watchingCount === 0
          ? "暂无直播间 ▾"
          : `聚合 (${selectedCount}/${watchingCount}) ▾`;
    }

    syncComposer();
  }

  function renderDanmakuTab(container) {
    const fallbackMain = Number(state.mainRoomId) || state.watchingIds[0] || 0;
    const targetRid = Number(state.focusedRoomId || fallbackMain);
    const sendTargetRid = getDmSendRoomId();
    const aggSet = getDmAggregateRoomSet();

    const roomOpts =
      state.watchingIds
        .map((id) => {
          const label = `${getRoomDisplayName(id)} (${id})`;
          return `<option value="${id}" ${Number(id) === targetRid ? "selected" : ""}>${escapeHtml(label)}</option>`;
        })
        .join("") || `<option value="">未选择直播间</option>`;

    const sendRoomOpts =
      state.watchingIds
        .map((id) => {
          const label = `${getRoomDisplayName(id)} (${id})`;
          return `<option value="${id}" ${Number(id) === sendTargetRid ? "selected" : ""}>${escapeHtml(label)}</option>`;
        })
        .join("") || `<option value="">未选择直播间</option>`;

    const aggItemsHtml =
      state.watchingIds.length === 0
        ? `<div class="bw-pop-loading" style="padding:12px 8px;">暂无正在观看的直播间</div>`
        : state.watchingIds
          .map((id) => {
            const rid = Number(id);
            const checked = aggSet.has(rid) ? "checked" : "";
            const label = `${getRoomDisplayName(rid)} (${rid})`;
            return `
                <label class="bw-dm-agg-item">
                  <input type="checkbox" value="${rid}" ${checked} />
                  <span title="${escapeHtml(label)}">${escapeHtml(label)}</span>
                </label>
              `;
          })
          .join("");

    const topSelectorHtml =
      state.dmScope === "all"
        ? `
          <div class="bw-dm-agg-wrap" id="bw-dm-agg-wrap">
            <button type="button" id="bw-dm-agg-btn" class="bw-select sm bw-dm-agg-btn">
              ${state.watchingIds.length === 0 ? "暂无直播间 ▾" : `聚合 (${aggSet.size}/${state.watchingIds.length}) ▾`}
            </button>
            <div id="bw-dm-agg-menu" class="bw-dm-agg-menu" style="display:none;">
              <div class="bw-dm-agg-actions">
                <button type="button" class="bw-mini-btn" id="bw-dm-agg-all">全选</button>
                <button type="button" class="bw-mini-btn" id="bw-dm-agg-none">清空</button>
              </div>
              <div class="bw-dm-agg-list">${aggItemsHtml}</div>
            </div>
          </div>
        `
        : `<select id="bw-dm-room-select" class="bw-select sm">${roomOpts}</select>`;

    const filteredDms = danmakuHistory.filter(visibleMessages(aggSet)).slice(-120);

    const listHtml = filteredDms.map(renderDanmuItemHtml).join("");

    container.innerHTML = `
      <div class="bw-dm-stream-pane">
        <div class="bw-dm-top">
          ${topSelectorHtml}
          <div class="bw-dm-pills">
            <button class="bw-mini-btn ${state.dmScope === "current" ? "active" : ""}" data-dm-scope="current">当前房</button>
            <button class="bw-mini-btn ${state.dmScope === "all" ? "active" : ""}" data-dm-scope="all">聚合</button>
            <button class="bw-mini-btn ${state.dmType === "sc" ? "active" : ""}" id="bw-dm-sc-toggle">仅SC</button>
          </div>
        </div>
        <div id="bw-dm-list" class="bw-dm-list">${listHtml}</div>
      </div>

      <div class="bw-dm-composer-pane">
        <div id="bw-composer-popup" class="bw-composer-popup" style="display:none;"></div>
        <div class="bw-composer-tools">
          <button type="button" class="bw-tool-btn" id="bw-btn-medal">🏅 粉丝牌</button>
          <button type="button" class="bw-tool-btn" id="bw-btn-emo">😊 表情</button>
          <select id="bw-dm-send-room-select" class="bw-select sm bw-dm-send-select" title="选择发送弹幕的目标直播间">${sendRoomOpts}</select>
        </div>
        <div class="bw-composer-input-row">
          <input type="text" id="bw-dm-input" class="bw-input" maxlength="40" placeholder="输入弹幕内容（回车发送）…" />
          <button type="button" id="bw-dm-send" class="bw-primary-btn">发送</button>
        </div>
      </div>
    `;

    const listEl = container.querySelector("#bw-dm-list");
    if (listEl) listEl.scrollTop = listEl.scrollHeight;

    const popupEl = container.querySelector("#bw-composer-popup");
    popupEl.addEventListener("click", (e) => e.stopPropagation());
    popupEl.addEventListener("pointerdown", (e) => e.stopPropagation());

    const roomSel = container.querySelector("#bw-dm-room-select");
    if (roomSel) {
      roomSel.addEventListener("change", (e) => {
        const nextRid = Number(e.target.value);
        state.focusedRoomId = nextRid;
        focus.audioFocus = nextRid;
        saveState();
        renderDanmakuTab(container);
      });
    }

    const aggWrap = container.querySelector("#bw-dm-agg-wrap");
    const aggBtn = container.querySelector("#bw-dm-agg-btn");
    const aggMenu = container.querySelector("#bw-dm-agg-menu");
    if (aggWrap && aggBtn && aggMenu) {
      const refreshAggregatedListOnly = () => {
        const nextSet = getDmAggregateRoomSet();
        aggBtn.textContent =
          state.watchingIds.length === 0
            ? "暂无直播间 ▾"
            : `聚合 (${nextSet.size}/${state.watchingIds.length}) ▾`;
        if (listEl) {
          const nextHtml = danmakuHistory
            .filter(visibleMessages(nextSet))
            .slice(-120)
            .map(renderDanmuItemHtml)
            .join("");
          listEl.innerHTML = nextHtml;
          listEl.scrollTop = listEl.scrollHeight;
        }
      };

      aggWrap.addEventListener("click", (e) => e.stopPropagation());
      aggBtn.addEventListener("click", () => {
        const isOpen = aggMenu.style.display !== "none";
        aggMenu.style.display = isOpen ? "none" : "flex";
      });

      aggMenu.querySelector("#bw-dm-agg-all")?.addEventListener("click", () => {
        state.dmAggregateIds = state.watchingIds.map(Number).filter(Boolean);
        saveState();
        aggMenu
          .querySelectorAll('input[type="checkbox"]')
          .forEach((cb) => (cb.checked = true));
        refreshAggregatedListOnly();
      });

      aggMenu.querySelector("#bw-dm-agg-none")?.addEventListener("click", () => {
        state.dmAggregateIds = [];
        saveState();
        aggMenu
          .querySelectorAll('input[type="checkbox"]')
          .forEach((cb) => (cb.checked = false));
        refreshAggregatedListOnly();
      });

      aggMenu.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        cb.addEventListener("change", () => {
          const checkedIds = [
            ...aggMenu.querySelectorAll('input[type="checkbox"]:checked'),
          ].map((el) => Number(el.value));
          state.dmAggregateIds = checkedIds;
          saveState();
          refreshAggregatedListOnly();
        });
      });
    }

    const sendRoomSel = container.querySelector("#bw-dm-send-room-select");
    if (sendRoomSel) {
      sendRoomSel.addEventListener("change", (e) => {
        if (draft.text || e.target.value === "current") return syncComposer();
        state.dmFollow = e.target.value === "follow";
        if (!state.dmFollow) state.dmSendRoomId = Number(e.target.value);
        syncComposer();
        saveState();
        if (popups.active() === "emoticon") {
          renderEmoticonPopupContent();
        }
      });
    }

    container.querySelectorAll("[data-dm-scope]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.dmScope = btn.dataset.dmScope;
        saveState();
        renderDanmakuTab(container);
      });
    });

    container
      .querySelector("#bw-dm-sc-toggle")
      .addEventListener("click", () => {
        state.dmType = state.dmType === "sc" ? "normal" : "sc";
        saveState();
        renderDanmakuTab(container);
      });

    container.querySelector("#bw-btn-medal").addEventListener("click", (e) => {
      e.stopPropagation();
      openComposerPopup("medal");
    });

    container.querySelector("#bw-btn-emo").addEventListener("click", (e) => {
      e.stopPropagation();
      openComposerPopup("emoticon");
    });

    const inputEl = container.querySelector("#bw-dm-input");
    const sendBtn = container.querySelector("#bw-dm-send");
    inputEl.value = draft.text;
    inputEl.addEventListener("input", () => {
      updateDraft(inputEl.value);
      syncComposer();
    });
    syncComposer();
    const doSend = async () => {
      if (draft.busy) return;
      const rid = draft.room;
      const txt = inputEl.value.trim();
      if (!txt) return;
      if (!canSendTo(rid)) return showToast("原直播间不可用，草稿已保留", true);
      draft.busy = true;
      syncComposer();
      try {
        await sendLiveDanmaku(rid, txt);
        recordSelfDanmaku(rid, txt);
        if (draft.room === rid && draft.text.trim() === txt) {
          draft.text = "";
          const currentInput = document.getElementById("bw-dm-input");
          if (currentInput) currentInput.value = "";
        }
        const dmListEl = document.getElementById("bw-dm-list");
        if (dmListEl) {
          requestAnimationFrame(() => {
            dmListEl.scrollTop = dmListEl.scrollHeight;
          });
        }
        const roomLabel = `${getRoomDisplayName(rid)} (${rid})`;
        showToast(`已发送弹幕到【${roomLabel}】`);
      } catch (err) {
        showToast(err.message || "发送失败", true);
      } finally {
        draft.busy = false;
        syncComposer();
        inputEl.focus();
      }
    };
    sendBtn.addEventListener("click", doSend);
    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) doSend();
    });
  }

  return { renderDanmakuTab, renderDanmakuHeaderOnly, syncComposer, enqueueDanmuRender };
}
