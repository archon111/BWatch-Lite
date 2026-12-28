import { escapeHtml, formatStickerUrl } from "./format.js";

//! src/ui/popups.js · 弹幕输入区的表情和勋章弹窗。
const QUICK_EMOJIS = [
  "😀",
  "😂",
  "🤣",
  "😍",
  "🥰",
  "😎",
  "🤔",
  "😭",
  "😡",
  "😱",
  "👍",
  "👏",
  "🙏",
  "🔥",
  "❤️",
  "🎉",
  "💯",
  "👀",
  "🤝",
  "💪",
  "✨",
  "🎵",
  "💤",
  "🥳",
  "🥹",
  "🫡",
  "🫠",
  "🤡",
  "🐶",
  "🐱",
];

export function createPopups({
  state, showToast, getRoomDisplayName, recordSelfDanmaku, composer, chatApi,
}) {
  const { canSendTo, getDmSendRoomId, sendLiveDanmaku } = composer;
  const { medalsState, fetchMyMedals, wearOrTakeOffMedal, fetchRoomEmoticons } = chatApi;
  let activePopupType = null;
  let activeEmoticonTab = "emoji";
  let medalFilterKeyword = "";

  function closeComposerPopup() {
    activePopupType = null;
    const pop = document.getElementById("bw-composer-popup");
    if (pop) {
      pop.style.display = "none";
      pop.innerHTML = "";
    }
  }

  async function openComposerPopup(type) {
    const pop = document.getElementById("bw-composer-popup");
    if (!pop) return;

    if (activePopupType === type && pop.style.display !== "none") {
      closeComposerPopup();
      return;
    }

    activePopupType = type;
    pop.style.display = "flex";
    pop.classList.toggle("open-down", state.sidebarDock === "top");
    pop.classList.toggle("open-up", state.sidebarDock !== "top");

    if (type === "emoticon") {
      await renderEmoticonPopupContent();
    } else if (type === "medal") {
      await renderMedalPopupContent();
    }
  }

  async function renderEmoticonPopupContent() {
    const pop = document.getElementById("bw-composer-popup");
    if (!pop || activePopupType !== "emoticon") return;

    const targetRid = getDmSendRoomId();
    pop.innerHTML = `<div class="bw-pop-loading">正在加载房间表情包…</div>`;

    let pkgs = [];
    if (targetRid) {
      try {
        pkgs = await fetchRoomEmoticons(targetRid);
      } catch (_) { }
    }
    if (activePopupType !== "emoticon") return;

    const allTabs = [
      { key: "emoji", name: "emoji", pkg_type: 0, emoticons: QUICK_EMOJIS },
      ...pkgs.map((p) => ({
        key: `pkg_${p.pkg_id}`,
        name: p.pkg_name,
        pkg_type: p.pkg_type,
        emoticons: p.emoticons,
      })),
    ];

    if (!allTabs.some((t) => t.key === activeEmoticonTab)) {
      activeEmoticonTab = "emoji";
    }
    const currentTabObj =
      allTabs.find((t) => t.key === activeEmoticonTab) || allTabs[0];

    const tabsHtml = allTabs
      .map(
        (t) => `
      <button type="button" class="bw-pop-tab ${t.key === activeEmoticonTab ? "active" : ""}" data-emo-tab="${escapeHtml(t.key)}">
        ${escapeHtml(t.name)}
      </button>
    `,
      )
      .join("");

    let gridHtml = "";
    if (currentTabObj.key === "emoji") {
      gridHtml =
        `<div class="bw-emo-grid is-emoji">` +
        currentTabObj.emoticons
          .map(
            (ch) => `
        <button type="button" class="bw-emo-cell is-emoji" data-emo-char="${escapeHtml(ch)}">${ch}</button>
      `,
          )
          .join("") +
        `</div>`;
    } else {
      gridHtml =
        `<div class="bw-emo-grid is-sticker">` +
        currentTabObj.emoticons
          .map((item, idx) => {
            const hasImg = Boolean(item.url);
            const locked = item.perm === 0;
            const imgTag = hasImg
              ? `<img class="bw-emo-img" src="${formatStickerUrl(item.url)}" alt="${escapeHtml(item.emoji)}" loading="lazy" />`
              : `<span class="bw-emo-fallback-txt">${escapeHtml(item.emoji)}</span>`;
            return `
          <button type="button" class="bw-emo-cell is-sticker ${locked ? "locked" : ""}" data-sticker-idx="${idx}" title="${escapeHtml(item.descript || item.emoji)}${locked ? "（需解锁）" : ""}">
            ${imgTag}
            <span class="bw-emo-label">${escapeHtml(item.emoji)}</span>
          </button>
        `;
          })
          .join("") +
        `</div>`;
    }

    pop.innerHTML = `
      <div class="bw-pop-tabs">${tabsHtml}</div>
      <div class="bw-pop-body">${gridHtml}</div>
    `;

    pop.querySelectorAll("[data-emo-tab]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        activeEmoticonTab = btn.dataset.emoTab;
        renderEmoticonPopupContent();
      });
    });

    pop.querySelectorAll("[data-emo-char]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const input = document.getElementById("bw-dm-input");
        if (input) {
          input.value += btn.dataset.emoChar;
          input.dispatchEvent(new Event("input"));
          input.focus();
        }
      });
    });

    pop.querySelectorAll("[data-sticker-idx]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const item = currentTabObj.emoticons[Number(btn.dataset.stickerIdx)];
        if (!item) return;

        if (currentTabObj.pkg_type === 1 && /^\[.+\]$/.test(item.emoji)) {
          const input = document.getElementById("bw-dm-input");
          if (input) {
            input.value += item.emoji;
            input.dispatchEvent(new Event("input"));
            input.focus();
          }
          return;
        }

        if (!canSendTo(targetRid) || targetRid !== getDmSendRoomId()) {
          showToast("请先选择目标直播间", true);
          return;
        }
        try {
          const isRoomEmoticon = Boolean(item.emoticon_unique);
          const payload = isRoomEmoticon ? item.emoticon_unique : item.emoji;
          await sendLiveDanmaku(targetRid, payload, {
            dmType: isRoomEmoticon ? 1 : 0,
          });
          recordSelfDanmaku(targetRid, item.emoji);
          const roomLabel = `${getRoomDisplayName(targetRid)} (${targetRid})`;
          showToast(`已发送表情【${item.emoji}】到【${roomLabel}】`);
        } catch (err) {
          showToast(err.message || "表情发送失败", true);
        }
      });
    });
  }

  async function renderMedalPopupContent(forceRefresh = false) {
    const pop = document.getElementById("bw-composer-popup");
    if (!pop || activePopupType !== "medal") return;

    if (!medalsState.loaded || forceRefresh) {
      pop.innerHTML = `<div class="bw-pop-loading">正在加载粉丝勋章列表…</div>`;
      try {
        await fetchMyMedals(forceRefresh);
      } catch (err) {
        if (activePopupType !== "medal") return;
        pop.innerHTML = `<div class="bw-pop-error">${escapeHtml(err.message || "加载失败")}</div>`;
        return;
      }
    }
    if (activePopupType !== "medal") return;

    const kw = medalFilterKeyword.trim().toLowerCase();
    const filtered = medalsState.items.filter(
      (m) =>
        !kw ||
        m.medal_name.toLowerCase().includes(kw) ||
        m.target_name.toLowerCase().includes(kw),
    );

    const wornBar = medalsState.wornMedal
      ? `
        <div class="bw-medal-worn-bar">
          <span>当前佩戴：<b>${escapeHtml(medalsState.wornMedal.medal_name)} Lv.${medalsState.wornMedal.level}</b>（${escapeHtml(medalsState.wornMedal.target_name)}）</span>
          <button type="button" class="bw-mini-btn" id="bw-medal-takeoff">卸下</button>
        </div>
      `
      : `<div class="bw-medal-worn-bar"><span>当前未佩戴粉丝牌</span></div>`;

    const listHtml =
      filtered.length === 0
        ? `<div class="bw-pop-loading">暂无匹配的粉丝勋章</div>`
        : filtered
          .map(
            (m) => `
          <div class="bw-medal-row ${m.wearing_status === 1 ? "wearing" : ""}" data-wear-id="${m.medal_id}">
            <div class="bw-medal-left">
              <span class="bw-medal-badge">${escapeHtml(m.medal_name)} <b>${m.level}</b></span>
              <span class="bw-medal-anchor">${escapeHtml(m.target_name)}</span>
            </div>
            <span class="bw-medal-action">${m.wearing_status === 1 ? "佩戴中" : "佩戴"}</span>
          </div>
        `,
          )
          .join("");

    pop.innerHTML = `
      <div class="bw-medal-toolbar">
        <input type="text" id="bw-medal-search" class="bw-input sm" placeholder="搜索粉丝牌或主播…" value="${escapeHtml(medalFilterKeyword)}" />
        <button type="button" class="bw-mini-btn" id="bw-medal-refresh">刷新</button>
      </div>
      ${wornBar}
      <div class="bw-pop-body">${listHtml}</div>
    `;

    const searchInput = pop.querySelector("#bw-medal-search");
    if (searchInput) {
      searchInput.addEventListener("click", (e) => e.stopPropagation());
      searchInput.addEventListener("input", (e) => {
        medalFilterKeyword = e.target.value;
        renderMedalPopupContent(false);
        const nextInput = document.getElementById("bw-medal-search");
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(
            nextInput.value.length,
            nextInput.value.length,
          );
        }
      });
    }

    const refreshBtn = pop.querySelector("#bw-medal-refresh");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        renderMedalPopupContent(true);
      });
    }

    const takeoffBtn = pop.querySelector("#bw-medal-takeoff");
    if (takeoffBtn) {
      takeoffBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          await wearOrTakeOffMedal(0, false);
          showToast("已卸下粉丝牌");
          renderMedalPopupContent(false);
        } catch (err) {
          showToast(err.message, true);
        }
      });
    }

    pop.querySelectorAll("[data-wear-id]").forEach((row) => {
      row.addEventListener("click", async (e) => {
        e.stopPropagation();
        const mid = Number(row.dataset.wearId);
        try {
          await wearOrTakeOffMedal(mid, true);
          showToast("粉丝牌佩戴成功");
          renderMedalPopupContent(false);
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  return { openComposerPopup, closeComposerPopup, renderEmoticonPopupContent, active: () => activePopupType };
}
