"""Offline regression tests. Use installed Chrome or Playwright Firefox."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright


# Only the test page substitutes the player/network boundaries. Use the production
# layout, buttons, status parser, polling, removal and persistence paths.
RELEASE = (Path(__file__).resolve().parents[1] / "BWatch.js").read_text(encoding="utf-8")
MOUNT = "//! src/main.js | mount BWatch"
assert RELEASE.count(MOUNT) == 1, "Missing or ambiguous mount marker in BWatch.js"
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
"""
SOURCE = RELEASE.replace(MOUNT, MOCK)
URL = "https://bwatch.invalid/bwatch"


def offline(route):
    if route.request.url in (URL, URL + "-other"):
        route.fulfill(content_type="text/html", body="<body>Offline test</body>")
    else:
        route.abort()


def open_fixture(page, url=URL):
    # Firefox rejects navigation in offline mode even for an intercepted URL.
    # Allow only the in-memory document, then disconnect before script execution.
    page.context.set_offline(False)
    try:
        page.goto(url)
    finally:
        page.context.set_offline(True)


def check_release(page):
    """Run both real entry paths without patching the generated script."""
    open_fixture(page, URL + "-other")
    page.evaluate(RELEASE)
    assert page.locator("#bwatch-launcher").count() == 1
    assert page.locator("#bw-grid").count() == 0
    open_fixture(page)
    page.evaluate("""() => {
      window.GM_getValue = () => ({activeTab:"layout", watchingIds:[], savedRooms:[],
                                   notifyAllFollowing:false});
      window.GM_setValue = () => {};
      window.GM_xmlhttpRequest = () => { throw Error("unexpected request"); };
    }""")
    page.evaluate(RELEASE)
    assert page.locator("#bw-grid").count() == 1
    assert page.locator("#bwatch-launcher").count() == 0
    assert page.evaluate("typeof window.app === 'undefined'")


def run(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(3000)
    page.route("**/*", offline)
    check_release(page)
    evaluate = page.evaluate
    click = page.click

    def open_rooms(n, mains, saved=None):
        open_fixture(page)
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
        assert evaluate("!!window.app && !!app.directorBoxes")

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
    page.wait_for_function("""() => {
      const pref = window.saved?.director.layoutByCount[3];
      return pref?.mode === 'custom' && pref.columns === 2 && pref.lastRow === 'stretch';
    }""")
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
    # Scene tests operate through the same controls as a user. All sources are synthetic.
    def scene(action):
        click(f'[data-scene="{action}"]')

    def use(index):
        click(f'[data-use="{index}"]')

    def create(name, scope=2, strategy="listen"):
        scene("new")
        page.fill("dialog[open] input[name=label]", name)
        click(f'dialog[open] [data-scope="{scope}"]')
        if scope >= 5:
            page.select_option("dialog[open] [name=strategy]", strategy)
        click("dialog[open] button[type=submit]")
        page.wait_for_selector("dialog[open]", state="detached")

    def change_rooms(ids):
        evaluate("""ids => {
          app.state.watchingIds = ids;
          app.syncGridSlots();
          app.renderSidebarContent();
        }""", ids)

    open_rooms(3, 3)
    click('[data-arrange="horizontal"]')
    create("横排")
    click('[data-arrange="vertical"]')
    create("竖排")
    page.select_option("[data-columns]", "2")
    use(0)
    check([1, 2, 3], 3)
    click('[data-arrange="vertical"]')
    page.wait_for_function("document.querySelector('[data-dirty]').textContent.includes('已修改')")
    scene("reset")
    check([1, 2, 3], 3)
    use(1)
    check([1, 2, 3], 1)
    scene("back")
    check([1, 2, 3], 3)
    scene("back")
    check([1, 2, 3], 1)
    scene("origin")
    check([1, 2, 3], 2)
    use(0)
    click('[data-arrange="vertical"]')
    scene("save")
    scene("exit")
    check([1, 2, 3], 2)
    change_rooms([4, 5, 6])
    use(0)
    check([4, 5, 6], 1)
    scene("copy")
    page.fill("dialog[open] input[name=label]", "副本")
    click("dialog[open] button[type=submit]")
    assert evaluate("app.state.scenes.length") == 3
    page.wait_for_function("window.saved?.scenes?.length === 3")
    open_rooms(0, 0, evaluate("window.saved"))
    scene("origin")
    assert evaluate("app.state.watchingIds") == [4, 5, 6]
    scene("manage")
    click('[data-edit="2"]')
    page.fill("dialog[open] input[name=label]", "更名")
    click("dialog[open] button[type=submit]")
    assert page.inner_text('[data-use="2"]') == "更名"
    scene("manage")
    page.once("dialog", lambda dialog: dialog.accept())
    click('[data-delete="2"]')
    assert evaluate("app.state.scenes.length") == 2
    click("dialog[open] [data-dismiss]")

    for strategy, expected in [
        ("replace", [1, 2]), ("listen", [1, 2, 4]),
        ("merge", [1, 2, 3, 4]), ("background", [1, 2, 3, 4]),
    ]:
        open_rooms(2, 2)
        create(strategy, 5, strategy)
        evaluate("app.state.streamPrefs[4] = {audioOnly:true}")
        change_rooms([3, 4])
        use(0)
        assert evaluate("app.state.watchingIds") == expected
        assert evaluate("app.director.mains") == [1, 2]
        assert evaluate("app.director.order.includes(3)") == (strategy == "merge")
        scene("origin")
        assert evaluate("app.state.watchingIds") == [3, 4]
        assert evaluate("!app.state.streamPrefs[3].audioOnly && app.state.streamPrefs[4].audioOnly")

    open_rooms(4, 3)
    evaluate("""() => {
      Object.assign(app.state.audioPrefs[1], {volume: 2, voiceDb: 6, duckMode: "exempt"});
      app.state.priorityRoom = "multi";
      app.state.priorityIds = [1, 2];
      app.state.dmScope = "all";
      app.state.dmSendRoomId = 1;
    }""")
    create("完整", 8, "replace")
    evaluate("""() => {
      Object.assign(app.state.audioPrefs[1], {volume: 1, voiceDb: 0, duckMode: "normal"});
      app.state.priorityRoom = "";
      app.state.dmScope = "current";
      app.state.dmSendRoomId = 2;
    }""")
    use(0)
    assert evaluate("app.state.audioPrefs[1].voiceDb === 6 && app.state.audioPrefs[1].volume === 2")
    assert evaluate("app.state.priorityRoom === 'multi' && app.state.dmScope === 'all'")
    assert evaluate("app.state.dmSendRoomId === 2")
    scene("origin")
    assert evaluate("app.state.audioPrefs[1].voiceDb === 0 && app.state.dmScope === 'current'")

    # Custom scope, cancelled changes and temporary edits across two scene switches.
    open_rooms(3, 3)
    scene("new")
    page.fill("dialog[open] input[name=label]", "只调声音")
    page.uncheck('dialog[open] [value="layout"]')
    page.uncheck('dialog[open] [value="positions"]')
    page.check('dialog[open] [value="mix"]')
    click("dialog[open] button[type=submit]")
    assert evaluate("Object.keys(app.state.scenes[0].data)") == ["mix"]
    create("切回布局")
    evaluate("app.state.audioPrefs[1].volume=2; app.state.dmScope='all'")
    click('[data-arrange="horizontal"]')
    use(0)
    check([1, 2, 3], 3)
    assert evaluate("app.state.audioPrefs[1].volume === 1 && app.state.dmScope === 'all'")
    evaluate("app.state.audioPrefs[1].volume=1.5")
    use(1)
    scene("back")
    assert evaluate("app.state.audioPrefs[1].volume === 1.5")
    assert evaluate("app.state.scenes[0].data.mix.sources[1].volume === 1")
    scene("origin")
    assert evaluate("app.state.audioPrefs[1].volume === 2")
    check([1, 2, 3], 3)

    open_rooms(2, 2)
    create("超限", 5, "merge")
    change_rooms(list(range(3, 15)))
    use(0)
    assert page.locator("dialog[open] [data-keep]").count() == 14
    click("dialog[open] [data-cancel]")
    assert evaluate("!app.state.sceneSession && app.state.watchingIds[0] === 3")
    use(0)
    page.check('dialog[open] [data-keep="13"]')
    assert page.is_disabled("dialog[open] [data-confirm]")
    page.uncheck('dialog[open] [data-keep="12"]')
    click("dialog[open] [data-confirm]")
    assert evaluate("app.state.watchingIds.length === 12 && app.state.watchingIds.includes(13)")
    scene("origin")
    assert evaluate("app.state.watchingIds") == list(range(3, 15))

    open_rooms(1, 1)
    evaluate("""() => {
      app.state.vodUseEmbed = true;
      app.state.activeVod = {bvid:"demo",page:1,title:"模拟视频",temporary:"omit-me"};
      app.syncGridSlots();
      app.renderSidebarContent();
    }""")
    create("第一集", 5)
    assert evaluate("!JSON.stringify(app.state.scenes).includes('omit-me')")
    evaluate("app.state.activeVod.page = 2; app.syncGridSlots()")
    use(0)
    click("dialog[open] [data-cancel]")
    assert evaluate("app.state.activeVod.page === 2 && !app.state.sceneSession")
    create("当前视频")
    use(1)
    evaluate("window.historyBefore = JSON.stringify(app.state.sceneSession)")
    use(0)
    click("dialog[open] [data-cancel]")
    assert evaluate("window.historyBefore === JSON.stringify(app.state.sceneSession)")
    use(0)
    click("dialog[open] [data-keep-video]")
    click("dialog[open] [data-confirm]")
    assert evaluate("app.state.activeVod.page === 2")
    scene("exit")
    use(0)
    click("dialog[open] [data-confirm]")
    assert evaluate("app.state.activeVod.page === 1")
    scene("origin")
    click("dialog[open] [data-confirm]")
    assert evaluate("app.state.activeVod.page === 2")
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=["chrome", "firefox"], default="chrome")
    args = parser.parse_args()
    with sync_playwright() as playwright:
        if args.browser == "firefox":
            browser = playwright.firefox.launch(headless=True)
        else:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        try:
            run(browser.new_page(viewport={"width": 1440, "height": 810}, offline=True))
        finally:
            browser.close()
        print(f"Director regression checks passed ({args.browser})")
