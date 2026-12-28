//! src/ui/sidebar.js · 停靠方向决定拖动增量。切换面板先清理前一个视图的临时资源。
export function resizeSidebar(dock, original, dx, dy) {
  if (dock === "left" || dock === "right") {
    const width = original.width + (dock === "left" ? dx : -dx);
    return { sidebarWidth: Math.max(280, Math.min(680, width)) };
  }
  if (dock === "top" || dock === "bottom") {
    const height = original.height + (dock === "top" ? dy : -dy);
    return { sidebarHeight: Math.max(150, Math.min(540, height)) };
  }
  return {};
}

export function createSidebar({ state, panels, stopMeters, closeComposerPopup, disposeFollowing }) {
  return function renderSidebarContent(container = document.getElementById("bw-sb-content")) {
    stopMeters();
    closeComposerPopup();
    if (!container) return;
    if (state.activeTab !== "rooms" || state.roomSubTab !== "following") disposeFollowing();
    container.className = `bw-sb-content tab-${state.activeTab}`;
    if (Object.hasOwn(panels, state.activeTab)) panels[state.activeTab](container);
  };
}
