import { escapeHtml, formatAvatarUrl, formatTimeShort } from "./format.js";

//! src/ui/notifications.js · 页面提醒和系统通知。提示音借用同一个音频上下文，独立于节目总线。
export function createNotifications({
  state, pageTimers, liveAlertLogs, ensureAudioContext, showToast, renderSidebarContent,
  setMainRoom, addWatchingRoom,
}) {
  function playLiveAlertChime() {
    if (!state.notifySound) return;
    try {
      const ctx = ensureAudioContext();
      const now = ctx.currentTime;
      const notes = [1046.5, 1318.5];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.3);
      });
    } catch (_) { }
  }

  async function requestDesktopNotifyPermission() {
    if (!("Notification" in window)) {
      showToast("当前浏览器不支持系统桌面通知", true);
      return false;
    }
    if (Notification.permission === "granted") return true;
    if (Notification.permission === "denied") {
      showToast("浏览器已拦截通知权限，请在地址栏左侧允许通知", true);
      return false;
    }
    const perm = await Notification.requestPermission();
    return perm === "granted";
  }

  function showInAppLiveBanner(alertObj) {
    let stack = document.getElementById("bw-alert-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "bw-alert-stack";
      document.body.appendChild(stack);
    }
    stack.classList.toggle("dock-left-side", state.sidebarDock === "right");

    const card = document.createElement("div");
    card.className = "bw-live-alert-card";
    card.innerHTML = `
      <img class="bw-alert-avatar" src="${formatAvatarUrl(alertObj.face)}" alt="" />
      <div class="bw-alert-body">
        <div class="bw-alert-top">
          <span class="bw-badge-live">刚刚开播</span>
          <span class="bw-alert-name">${escapeHtml(alertObj.uname)}</span>
          <span class="bw-alert-time">${formatTimeShort(alertObj.ts)}</span>
        </div>
        <div class="bw-alert-title" title="${escapeHtml(alertObj.title)}">${escapeHtml(alertObj.title || "正在直播")}</div>
        <div class="bw-alert-btns">
          <button type="button" class="bw-mini-btn active" data-alert-watch>立即观看</button>
          <button type="button" class="bw-mini-btn" data-alert-main>★ 主屏打开</button>
          <button type="button" class="bw-mini-btn" data-alert-dismiss>关闭</button>
        </div>
      </div>
    `;

    // 卡片本身作为键。自动关闭、手动关闭与被新卡片挤出共用同一任务。
    const closeCard = () => {
      if (card.classList.contains("hiding")) return;
      card.classList.add("hiding");
      pageTimers.after(card, 200, () => card.remove());
    };

    if (!alertObj.room_id) {
      card.querySelector("[data-alert-watch]").remove();
      card.querySelector("[data-alert-main]").remove();
    }
    card.querySelector("[data-alert-watch]")?.addEventListener("click", () => {
      alertObj.read = true;
      updateUnreadAlertBadge();
      addWatchingRoom(alertObj.room_id);
      closeCard();
    });

    card.querySelector("[data-alert-main]")?.addEventListener("click", () => {
      alertObj.read = true;
      updateUnreadAlertBadge();
      setMainRoom(alertObj.room_id, true);
      closeCard();
    });

    card.querySelector("[data-alert-dismiss]").addEventListener("click", () => {
      alertObj.read = true;
      updateUnreadAlertBadge();
      closeCard();
    });

    stack.appendChild(card);
    while (stack.children.length > 4) {
      pageTimers.cancel(stack.firstElementChild);
      stack.firstElementChild.remove();
    }

    pageTimers.after(card, 12000, closeCard);
    card.addEventListener("mouseenter", () => {
      if (!card.classList.contains("hiding")) pageTimers.cancel(card);
    });
    card.addEventListener("mouseleave", () => {
      if (!card.classList.contains("hiding")) pageTimers.after(card, 5000, closeCard);
    });
  }

  function triggerLiveStartAlert(roomObj, isTest = false) {
    const rid = Number(roomObj.room_id);
    const alertObj = {
      id: `${Date.now()}_${rid}`,
      room_id: rid,
      uid: Number(roomObj.uid || 0),
      uname: roomObj.uname || `主播 ${rid}`,
      face: roomObj.face || "",
      title: roomObj.title || "开播啦！",
      area_name: roomObj.area_name || "",
      ts: Date.now(),
      read: false,
    };

    if (!isTest) {
      liveAlertLogs.unshift(alertObj);
      if (liveAlertLogs.length > 50) liveAlertLogs.pop();
      updateUnreadAlertBadge();
    }

    playLiveAlertChime();
    showInAppLiveBanner(alertObj);

    if (
      state.notifyDesktop &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        const n = new Notification(`🔴 ${alertObj.uname} 开播了！`, {
          body: alertObj.title || "点击立即加入多画面导播台",
          icon: formatAvatarUrl(alertObj.face, 128),
          tag: `bwatch_live_${rid}`,
        });
        n.onclick = () => {
          window.focus();
          alertObj.read = true;
          updateUnreadAlertBadge();
          if (rid) addWatchingRoom(rid);
          n.close();
        };
      } catch (_) { }
    }

    if (state.activeTab === "rooms") renderSidebarContent();
  }

  function updateUnreadAlertBadge() {
    const unread = liveAlertLogs.filter((x) => !x.read).length;
    const badge = document.getElementById("bw-nav-alert-badge");
    if (badge) {
      badge.style.display = unread > 0 ? "inline-block" : "none";
      badge.textContent = unread > 9 ? "9+" : String(unread);
    }
  }

  function notifyOffline(msg) {
    showToast(msg);

    if (state.notifySound && typeof playLiveAlertChime === "function") {
      try {
        playLiveAlertChime();
      } catch (_) { }
    }

    if (state.notifyDesktop) {
      try {
        if (typeof GM_notification === "function") {
          GM_notification({
            title: "BWatch 下播提醒",
            text: msg,
            timeout: 5000,
          });
        } else if (
          typeof Notification !== "undefined" &&
          Notification.permission === "granted"
        ) {
          new Notification("BWatch 下播提醒", { body: msg });
        }
      } catch (_) { }
    }
  }

  return {
    playLiveAlertChime, requestDesktopNotifyPermission, triggerLiveStartAlert,
    updateUnreadAlertBadge, notifyOffline, showInAppLiveBanner,
  };
}
