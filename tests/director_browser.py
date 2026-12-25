"""Offline browser regression tests. Run with Python, Playwright and installed Chrome."""
from pathlib import Path
import re

from playwright.sync_api import sync_playwright


# Only the test page substitutes the player/network boundaries. Use the production
# layout, buttons, status parser, polling, removal and persistence paths.
SOURCE = (Path(__file__).resolve().parents[1] / "BWatch.js").read_text(encoding="utf-8")
SOURCE = re.sub(r'<link rel="preconnect".*?>', '', SOURCE)
MOCK = """
  startLiveMonitorLoop = connectRoomDanmakuWs = () => {};
  safeFetchJson = async () => ({code: 0, data: {by_room_ids: window.statuses}});
  loadStreamIntoInstance = id => {
    const item = activeInstances.get(id);
    item.loadedAudioOnly = isRoomAudioOnly(id);
    item.loads = (item.loads || 0) + 1;
    Object.defineProperty(item.video, "readyState", { value: 3, configurable: true });
  };
  window.app = {state, director, activeInstances, interruptions, markInterrupted,
    clearInterruption, addWatchingRoom, removeWatchingRoom, syncGridSlots,
    handleWatchedRoomOffline, runLiveStatusCheck, renderSidebarContent, directorBoxes};
  injectStylesAndMountShell();
"""
SOURCE = SOURCE.replace("  injectStylesAndMountShell();", MOCK)
SOURCE = SOURCE.replace("window.stop();", "").replace("test(location.pathname)", 'test("/bwatch")')


def run(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(3000)
    page.route("**/*", lambda route: route.abort())
    evaluate = page.evaluate
    click = page.click

    def open_rooms(n, mains, saved=None):
        page.goto("about:blank")
        evaluate("""config => {
          window.GM_getValue = () => config;
          window.GM_setValue = (_, value) => window.saved = structuredClone(value);
          window.GM_xmlhttpRequest = () => { throw Error("unexpected network request"); };
        }""", saved or {
            "activeTab": "layout", "watchingIds": list(range(1, n + 1)),
            "savedRooms": [{"room_id": i, "uname": f"模拟 {i}"} for i in range(1, 13)],
            "notifyAllFollowing": False, "notifyDesktop": False, "notifySound": False,
            "director": {"mode": "multi", "mains": list(range(1, mains + 1)),
                         "pairDirection": "vertical"},
        })
        evaluate(SOURCE)

    def poll(statuses):
        evaluate("""statuses => {
          window.statuses = Object.fromEntries(Object.entries(statuses).map(
            ([id, value]) => [id, {live_status: value}]));
          return app.runLiveStatusCheck(false);
        }""", {str(key): value for key, value in statuses.items()})

    def check(ids, columns):
        assert evaluate("app.director.mains") == ids
        assert page.locator(".bw-map [data-thumb].major").count() == len(ids)
        assert page.locator("#bw-grid .is-main").count() == len(ids)
        if len(ids) > 1:
            assert page.input_value("[data-columns]") == str(columns)
        else:
            assert page.locator("[data-arrange]:enabled").count() == 0
        assert evaluate("""() => [...app.activeInstances.values()].every(i => i.loads === 1)""")

    open_rooms(3, 3)
    click('[data-arrange="horizontal"]')
    check([1, 2, 3], 3)
    poll({1: None, 2: "", 3: -1})
    check([1, 2, 3], 3)
    evaluate("app.markInterrupted(2)")
    check([1, 2, 3], 3)
    poll({2: 0})
    check([1, 3], 1)  # migrated two-screen direction
    assert evaluate("!app.interruptions.has(2) && !app.activeInstances.has(2)")
    click('[data-arrange="horizontal"]')
    evaluate("app.addWatchingRoom(2)")
    click('[data-room-key="2"] [data-do="main"]')
    check([1, 3, 2], 3)
    click('[data-arrange="custom"][data-cols="2"]')
    for align, x, width in [("center", 25, 50), ("left", 0, 50), ("stretch", 0, 100)]:
        click(f'[data-align="{align}"]')
        assert evaluate("app.directorBoxes()[2]") == [x, 50, width, 50]
    page.wait_for_function("window.saved?.director.layoutByCount[3]?.lastRow === 'stretch'")
    open_rooms(0, 0, evaluate("window.saved"))
    check([1, 3, 2], 2)
    poll({2: "0"})
    check([1, 3], 2)
    poll({3: 0})
    check([1], 1)
    poll({1: 0})
    check([], 0)
    assert page.locator(".bw-empty-stage").count() == 1

    open_rooms(5, 3)
    poll({2: 0})
    check([1, 3], 1)
    poll({1: 0, 3: 0})
    check([], 0)
    assert evaluate("app.director.order") == [4, 5]
    assert evaluate("app.directorBoxes()[4][1]") == 0
    click('[data-room-key="5"] [data-do="main"]')
    check([5], 1)
    open_rooms(5, 3)
    click('[data-main-tab="settings"]')
    page.select_option("#bw-cfg-offline-fill", "fill")
    click('[data-main-tab="layout"]')
    click('[data-room-key="4"] [data-do="lock"]')
    poll({2: 0})
    assert evaluate("app.director.mains") == [1, 5, 3]
    open_rooms(6, 3)
    evaluate("app.state.offlineFill = true")
    poll({2: 0, 3: 0, 4: 0})
    assert evaluate("app.director.mains") == [1, 5, 6]
    # A missing or locked replacement must not leave a stale main or an empty row.
    open_rooms(5, 3)
    evaluate("""() => {
      app.state.offlineFill = true;
      app.director.locked = [4];
      app.state.streamPrefs[5].audioOnly = true;
      app.syncGridSlots();
      app.renderSidebarContent();
    }""")
    poll({2: 0})
    assert evaluate("app.director.mains") == [1, 3]
    assert evaluate("app.director.order") == [1, 3, 4]
    assert evaluate("app.activeInstances.has(5)")

    open_rooms(3, 3)
    click('[data-main-tab="danmaku"]')
    page.select_option('#bw-dm-send-room-select', '2')
    page.fill('#bw-dm-input', 'draft')
    evaluate("""() => {
      app.state.priorityRoom = "multi";
      app.state.priorityIds = [1, 2];
      app.state.activeVod = {bvid: "demo", title: "模拟视频", page: 1};
      app.state.vodUseEmbed = true;
      app.director.mains = ["vod", 1, 2];
      app.syncGridSlots();
      window.originalVod = document.querySelector("[data-vod-tile]");
    }""")
    poll({2: 0})
    assert evaluate("app.director.mains") == ["vod", 1]
    assert evaluate("originalVod && originalVod.isConnected")
    assert evaluate("app.state.priorityRoom") == "1"
    assert page.input_value("#bw-dm-input") == "draft"
    assert page.is_disabled("#bw-dm-send")

    open_rooms(3, 3)
    evaluate("app.state.autoCloseOffline = false; app.handleWatchedRoomOffline(2, {live_status:0})")
    assert evaluate("app.interruptions.has(2) && app.activeInstances.has(2)")

    open_rooms(12, 12)
    for n in range(12, 1, -1):
        for columns in (1, n, max(2, n // 2)):
            page.select_option("[data-columns]", str(columns))
            check(list(range(1, n + 1)), columns)
            assert evaluate("""() => {
              const boxes = Object.values(app.directorBoxes());
              return boxes.every(([x,y,w,h]) => w>0 && h>0 && x>=0 && y>=0 &&
                x+w<=100.001 && y+h<=100.001) &&
                Math.abs(boxes.reduce((sum,r) => sum+r[2]*r[3],0)-10000)<0.01;
            }""")
        poll({n: 0})
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", headless=True)
        run(browser.new_page(viewport={"width": 1440, "height": 810}))
        browser.close()
        print("Director regression checks passed")
