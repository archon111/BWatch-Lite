"""Offline regression tests. Use installed Chrome or Playwright Firefox."""
import argparse
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright


# Smoke, player and audio checks run the unmodified release with offline inputs.
ROOT = Path(__file__).resolve().parents[1]
RELEASE = (ROOT / "BWatch.js").read_text(encoding="utf-8")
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


def track_tasks(page):
    # Count live registrations, not just how often setup ran.
    page.evaluate("""() => {
      const pending = new Map();
      for (const kind of ["Timeout", "Interval"]) {
        const start = window["set"+kind].bind(window);
        const clear = window["clear"+kind].bind(window);
        window["set"+kind] = (fn, ms, ...args) => {
          const id = start(() => {
            if (kind === "Timeout") pending.delete(id);
            fn(...args);
          }, ms);
          pending.set(id,ms);
          return id;
        };
        window["clear"+kind] = id => {pending.delete(id); clear(id);};
      }
      window.tasksAt = ms => [...pending.values()].filter(value => value === ms).length;
      const listeners = new Set();
      for (const action of ["add","remove"]) {
        const original = document[action+"EventListener"].bind(document);
        document[action+"EventListener"] = (type, fn, opts) => {
          if (type === "visibilitychange") {
            if (action === "add") listeners.add(fn);
            else listeners.delete(fn);
          }
          return original(type,fn,opts);
        };
      }
      window.visibilityListeners = () => listeners.size;
    }""")


def check_players(page):
    open_fixture(page)
    track_tasks(page)
    page.evaluate(Path(__file__).with_name("player_browser.js").read_text(encoding="utf-8"))
    page.evaluate(RELEASE)
    page.wait_for_function("playback.video.length && playback.manifests.length")
    assert page.evaluate("playback.video") == [True]
    # Fake decoders have no blob source. Trigger the mix timer through the actual panel.
    page.evaluate("document.querySelector('[data-bus=autoLevel]').dispatchEvent(new Event('change'))")
    assert page.evaluate("tasksAt(100)") == 1
    page.evaluate("document.querySelector('[data-mix-ao=\"1\"]').click()")
    page.wait_for_function("playback.video.length === 2")
    assert page.evaluate("playback.video") == [True, False]
    assert page.locator("#bw-audio-pool [data-room-id]").count() == 1
    page.evaluate("document.querySelector('[data-mix-ao=\"1\"]').click()")
    page.wait_for_function("playback.video.length === 3")
    assert page.evaluate("playback.video") == [True, False, True]
    assert page.evaluate("playback.closed") == 2
    assert page.evaluate("""() => {
      const slider = document.querySelector(".bw-vod-seek");
      const add = window.addEventListener, remove = window.removeEventListener;
      const events = {pointercancel: new Set(), pointerup: new Set()};
      window.addEventListener = function(type, fn, opts) {
        events[type]?.add(fn);
        return add.call(window, type, fn, opts);
      };
      window.removeEventListener = function(type, fn, opts) {
        events[type]?.delete(fn);
        return remove.call(window, type, fn, opts);
      };
      try {
        for (const event of ["pointerup","pointerup","pointercancel"]) {
          slider.dispatchEvent(new PointerEvent("pointerdown"));
          window.dispatchEvent(new PointerEvent(event));
          if (events.pointerup.size || events.pointercancel.size) return false;
        }
        return true;
      } finally {
        window.addEventListener = add;
        window.removeEventListener = remove;
      }
    }""")
    page.keyboard.press("ArrowRight")
    assert page.evaluate("playback.seek") == [5]
    page.evaluate("document.querySelector('.bw-vod-qn').dispatchEvent(new Event('change'))")
    page.wait_for_function("playback.manifests.length === 2")
    assert page.evaluate("playback.resets === 1 && playback.revoked.length === 1 && playback.revoked[0] === playback.manifests[0]"), page.evaluate("playback.revoked.length")
    page.evaluate("document.querySelector('.bw-btn-vod-mode').click()")
    assert page.locator(".bw-vod-iframe").count() == 1
    assert page.locator('[data-mix-vol="vod"]').count() == 0
    assert page.evaluate("playback.resets === 2 && playback.revoked.length === 2 && playback.revoked[1] === playback.manifests[1]")
    # Closing while a fallback is pending must not start DASH on a detached tile.
    page.evaluate("playback.missingIndex = true; document.querySelector('.bw-btn-vod-mode').click()")
    page.wait_for_function("!!playback.finishFallback")
    page.evaluate("document.querySelector('.bw-btn-vod-close').click()")
    page.evaluate("playback.finishFallback()")
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => resolve(true)))")
    assert page.evaluate("playback.manifests.length") == 2, page.evaluate("playback.manifests.length")
    page.evaluate("document.querySelector('.bw-btn-close').click()")
    assert page.evaluate("playback.closed === 3 && !tasksAt(100) && !tasksAt(2000)")
    assert page.locator("#bw-grid .bw-tile").count() == 0


def check_mixer(page):
    """Check the visible presets against the values saved by the release."""
    open_fixture(page)
    track_tasks(page)
    page.evaluate(Path(__file__).with_name("player_browser.js").read_text(encoding="utf-8"))
    page.evaluate("""() => {
      const initial = GM_getValue();
      initial.sidebarWidth = 280;
      initial.activeVod.title = "demo".repeat(20);
      initial.levelTarget = -27;
      window.GM_getValue = () => initial;
    }""")
    page.evaluate(RELEASE)
    page.wait_for_function("playback.video.length && playback.manifests.length")
    target = page.locator('[data-bus="levelTarget"]')
    assert target.input_value() == "-27"
    assert "偏轻" in target.locator("option:checked").inner_text()
    assert not page.locator(".bw-bus-card details").evaluate("el => el.open")
    page.locator(".bw-bus-card summary").click()
    for value, label, delta in [(-30, "轻柔", "−6"), (-27, "偏轻", "−3"),
                                (-24, "标准", "0"), (-18, "较响", "+6"), (-21, "偏响", "+3")]:
        target.select_option(str(value))
        selected = target.locator("option:checked").inner_text()
        assert label in selected and f"{delta} dB" in selected, selected
        info = page.locator(".bw-bus-card details").inner_text()
        assert f"{value} dBFS RMS" in info and "±12 dB" in info and "3 秒" in info, info
    page.wait_for_function("window.saved?.levelTarget === -21")
    saved = page.evaluate("window.saved")
    page.click('[data-main-tab="layout"]')
    assert page.evaluate("tasksAt(80)") == 0
    page.click('[data-main-tab="mixer"]')
    assert target.input_value() == "-21"
    timers = page.evaluate("[tasksAt(80), tasksAt(100)]")
    assert timers == [1, 1], timers
    assert page.locator("#bw-sb-content").evaluate("el => el.scrollWidth <= el.clientWidth")
    page.uncheck('[data-bus="autoLevel"]')
    assert not target.count() and not page.locator(".bw-bus-card details").count()

    # Load a fresh document from the actual saved configuration.
    open_fixture(page)
    page.evaluate(Path(__file__).with_name("player_browser.js").read_text(encoding="utf-8"))
    page.evaluate("config => { window.GM_getValue = () => config; }", saved)
    page.evaluate(RELEASE)
    assert target.input_value() == "-21" and "+3 dB" in target.locator("option:checked").inner_text()


def check_compensation(page):
    """Exercise live and VOD badges without sending audio to a speaker."""
    open_fixture(page)
    track_tasks(page)
    page.evaluate(Path(__file__).with_name("player_browser.js").read_text(encoding="utf-8"))
    page.evaluate("""() => {
      window.AudioContext = function() {
        const ctx = new OfflineAudioContext(2, 2048, 44100);
        Object.defineProperty(ctx, "state", {value:"running"});
        ctx.createMediaElementSource = () => ctx.createGain();
        return ctx;
      };
    }""")
    page.evaluate(RELEASE)
    page.wait_for_function("playback.video.length && playback.manifests.length")
    page.evaluate("""() => {
      window.liveSample = document.querySelector('[data-room-id="1"] video');
      window.vodSample = document.querySelector('.bw-vod-video');
      for (const video of [liveSample, vodSample]) {
        Object.defineProperties(video, {
          currentSrc:{value:"blob:offline"}, readyState:{value:3, writable:true},
          paused:{value:false, writable:true},
        });
        video.dispatchEvent(new Event("loadedmetadata"));
      }
    }""")
    page.click('[data-main-tab="mixer"]')
    live = page.locator('[data-mix-meter="1"]')
    vod = page.locator('[data-mix-meter="vod"]')
    page.evaluate("""() => {
      window.setSampleGain = (video, value) => {
        const param = video._bwAudioChain.autoGain.gain;
        param.cancelScheduledValues(0);
        param.value = value;
      };
      setSampleGain(liveSample, 2);
      liveSample._bwAudioChain.duckGain.gain.value = 0.5;
    }""")
    live.get_by_text("避让", exact=False).wait_for()
    assert "自动调高 +6.0 dB" in live.inner_text(), live.inner_text()
    assert "优先音源" in vod.inner_text() and not vod.locator(".bw-gain-badge").is_visible()
    page.check('[data-level-room="vod"]')
    # Opting in resets the old gain. Supply the new reading only after that reset.
    page.evaluate("setSampleGain(vodSample, 0.5)")
    vod.get_by_text("自动调低", exact=False).wait_for()
    assert "自动调低 −6.0 dB" in vod.inner_text() and "优先音源" in vod.inner_text()
    for gain, label in [(1.001, "无补偿 0.0"), (0.999, "无补偿 0.0"),
                        (3.98107, "自动调高 +12.0"), (0.25119, "自动调低 −12.0")]:
        page.evaluate("gain => setSampleGain(liveSample, gain)", gain)
        live.get_by_text(label + " dB", exact=True).wait_for()
    badge = live.locator(".bw-gain-badge")
    for prop, off, on in [("paused", True, False), ("readyState", 1, 3), ("muted", True, False)]:
        page.evaluate("([prop, value]) => liveSample[prop] = value", [prop, off])
        badge.wait_for(state="hidden")
        page.evaluate("([prop, value]) => liveSample[prop] = value", [prop, on])
        badge.wait_for(state="visible")
    page.uncheck('[data-level-room="1"]')
    badge.wait_for(state="hidden")
    page.check('[data-level-room="1"]')
    badge.wait_for(state="visible")
    page.click('[data-mix-ao="1"]')
    page.wait_for_function("playback.video.length === 2 && playback.video[1] === false")
    page.evaluate("setSampleGain(liveSample, 2)")
    live.get_by_text("自动调高 +6.0 dB", exact=True).wait_for()
    page.click('[data-mix-mute="1"]')
    badge.wait_for(state="hidden")
    page.uncheck('[data-bus="autoLevel"]')
    assert not page.locator(".bw-gain-badge:visible").count()
    assert "优先音源" in vod.inner_text()
    assert page.evaluate("tasksAt(80) === 1 && tasksAt(100) === 1")


def check_audio(page):
    # Render four channels in memory. Channels 0/1 measure the final bus, channel 2
    # taps the manual gain before processing. No signal goes to system audio.
    open_fixture(page)
    page.evaluate(Path(__file__).with_name("player_browser.js").read_text(encoding="utf-8"))
    page.evaluate("""() => {
      window.GM_getValue = () => ({
        activeTab:"mixer", watchingIds:[1], savedRooms:[], busLimit:false,
        autoLevel:false, priorityRoom:"", notifyAllFollowing:false,
        audioPrefs:{1:{volume:1,pan:0,muted:false,voiceDb:0}},
      });
      const ctx = window.offlineMix = new OfflineAudioContext(4,8192,44100);
      ctx.destination.channelInterpretation = "discrete";
      ctx.createMediaElementSource = () => {
        const input = ctx.createConstantSource();
        input.offset.value = 0.0625;
        input.start();
        return input;
      };
      // Simulate a running media context, but use real offline nodes for the complete graph.
      window.AudioContext = function() {
        return new Proxy(ctx, { get(target, name) {
          if (name === "state") return "running";
          const value = target[name];
          return typeof value === "function" ? value.bind(target) : value;
        }});
      };
    }""")
    page.evaluate(RELEASE)
    page.wait_for_function("playback.video.length === 1")
    result = page.evaluate("""async () => {
      const video = document.querySelector("#bw-grid video");
      Object.defineProperty(video,"currentSrc",{value:"blob:offline"});
      video.dispatchEvent(new Event("loadedmetadata"));
      const chain = video._bwAudioChain;
      const volume = document.querySelector("[data-mix-vol]");
      volume.value = 300;
      volume.dispatchEvent(new Event("input"));
      const limiter = document.querySelector("[data-bus=busLimit]");
      limiter.checked = true;
      limiter.dispatchEvent(new Event("change"));
      const tap = offlineMix.createChannelMerger(4);
      chain.gainNode.connect(tap,0,2);
      tap.connect(offlineMix.destination);
      // Supply a loud signal after the per-source compressor to exercise the final limiter.
      const extra = offlineMix.createConstantSource();
      extra.offset.value = 4;
      extra.connect(chain.pannerNode);
      extra.start();
      const output = await offlineMix.startRendering();
      const peak = index => Math.max(...output.getChannelData(index).map(Math.abs));
      return {manual:peak(2), bus:peak(0), same:video._bwAudioChain === chain};
    }""")
    assert result["same"] and abs(result["manual"] - 0.1875) < 0.0001, result
    assert 0.5 < result["bus"] <= 0.89126, result


def check_live_recovery(page):
    """Use the bundled player and its real playing listener with an offline decoder."""
    open_fixture(page)
    page.clock.install(time=1700000000)
    page.clock.pause_at(1700000001)
    for audio_only in (False, True):
        open_fixture(page)
        page.evaluate(Path(__file__).with_name("player_browser.js").read_text(encoding="utf-8"))
        page.evaluate("""audioOnly => {
          const config = GM_getValue(), request = fetch;
          window.GM_getValue = () => ({...config, activeVod:null, audioOnly});
          window.fetch = async (url, options) => {
            if (!new URL(url).pathname.endsWith("/getInfoByRoom")) return request(url, options);
            await new Promise(resolve => { playback.reply = resolve; });
            return new Response(JSON.stringify({code:0,data:{room_info:{live_status:1}}}));
          };
        }""", audio_only)
        page.evaluate(RELEASE)
        page.wait_for_function("playback.video.length === 1", polling=50)
        page.evaluate("""() => {
          window.sample = document.querySelector('[data-room-id="1"] video');
          Object.defineProperties(sample, {
            paused: {value:false}, currentTime: {value:2, writable:true},
          });
          sample.dispatchEvent(new Event("playing"));
        }""")
        page.clock.run_for(8000)
        assert page.evaluate("typeof playback.reply === 'function'")
        # A single playing event without progress must not disable further retries.
        page.evaluate("sample.dispatchEvent(new Event('playing')); playback.reply()")
        page.clock.run_for(2000)
        assert page.evaluate("playback.video") == [not audio_only] * 2

        # A real recovery during the retry delay should keep the same decoder.
        page.evaluate("sample.currentTime = 4; playback.reply = null")
        page.clock.run_for(8000)
        assert page.evaluate("typeof playback.reply === 'function'")
        page.evaluate("playback.reply()")
        page.evaluate("sample.dispatchEvent(new Event('playing')); sample.currentTime = 5")
        for _ in range(4):
            page.evaluate("sample.currentTime += 2")
            page.clock.run_for(2000)
        assert page.evaluate("playback.video.length") == 2
        # No room-status response on the next stall. The same room must still retry.
        page.clock.run_for(12000)
        assert page.evaluate("playback.video") == [not audio_only] * 3


def run(page, layout_only=False):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(3000)
    page.route("**/*", offline)
    if not layout_only:
        check_release(page)
        check_players(page)
        check_mixer(page)
        check_compensation(page)
        check_audio(page)
    # Only director scenarios expose internal controls, via a separate in-memory bundle.
    fixture = subprocess.check_output(["node", "tests/build-director.js"], cwd=ROOT, encoding="utf-8")
    evaluate = page.evaluate
    click = page.click

    def open_rooms(n, mains, saved=None):
        open_fixture(page)
        track_tasks(page)
        evaluate("""config => {
          window.GM_getValue = () => config;
          window.GM_setValue = (key, value) => {
            if (key !== "bwatch_monitor_ui_v3") throw Error("storage key changed");
            window.saved = structuredClone(value);
          };
          window.GM_xmlhttpRequest = () => { throw Error("unexpected network request"); };
          window.pages = [];
          window.posts = 0;
          window.WebSocket = class {
            close() {}
            send() { throw Error("unexpected socket send"); }
          };
          window.fetch = async (url, options) => {
            const {pathname, searchParams} = new URL(url);
            if (options?.method === "POST") {
              window.posts++;
              throw Error("POST blocked in offline fixture");
            }
            const reply = data => new Response(JSON.stringify({code:0, data}));
            if (pathname.endsWith("/following")) {
              const n = Number(searchParams.get("page"));
              pages.push(n);
              if (n === 2 && pages.length === 2) throw Error("offline retry");
              const ids = n === 1 ? [1] : n === 2 ? [1,2] : [];
              return reply({list: ids.map(roomid => ({roomid, live_status:1})), has_more:n < 2});
            }
            if (pathname.endsWith("/getRoomBaseInfo")) return reply({by_room_ids: window.statuses});
            if (pathname.endsWith("/getInfoByRoom")) return reply({room_info:{live_status:1}});
            if (pathname.endsWith("/room_init")) return reply({room_id:searchParams.get("id")});
            if (pathname.endsWith("/nav") || pathname.endsWith("/getDanmuInfo")) return reply({});
            throw Error("unexpected offline request");
          };
        }""", saved or {
            "activeTab": "layout", "watchingIds": list(range(1, n + 1)),
            "savedRooms": [{"room_id": i, "uname": f"模拟 {i}"} for i in range(1, 13)],
            "notifyAllFollowing": False, "notifyDesktop": False, "notifySound": False,
            "director": {"mode": "multi", "mains": list(range(1, mains + 1)),
                         "pairDirection": "vertical"},
        })
        evaluate(fixture)
        assert evaluate("!!window.app && !!app.directorBoxes")
        assert evaluate("app.activeInstances.size") == (len(saved["watchingIds"]) if saved else n)
        assert evaluate("[...app.activeInstances.values()].every(i => i.loads === 1)")

    def poll(statuses):
        evaluate("""statuses => {
          window.statuses = Object.fromEntries(Object.entries(statuses).map(
            ([id, value]) => [id, {live_status: value}]));
          return app.checkLiveStatusChanges(false);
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

    def verify_smart_grid(n):
        assert evaluate("""n => {
          const stage=document.querySelector("#bw-grid"), sr=stage.getBoundingClientRect();
          const map=document.querySelector(".bw-map"), mr=map.getBoundingClientRect();
          const tiles=[...stage.querySelectorAll("[data-stage-slot]")], boxes=app.directorBoxes();
          const matches=(r,o,x,y,w,h) => Math.abs((r.left+r.width/2-o.left)/o.width*100-(x+w/2))<0.5 &&
              Math.abs((r.top+r.height/2-o.top)/o.height*100-(y+h/2))<0.5;
          return tiles.length===n && !stage.querySelector(".bw-strip") && tiles.every(tile=>{
            const id=tile.dataset.stageSlot, tr=tile.getBoundingClientRect();
            const br=map.querySelector('[data-thumb="'+id+'"]')?.getBoundingClientRect();
            const [x,y,w,h]=boxes[id]||[];
            return br && tr.width>0 && tr.height>0 && !tile.hidden &&
              tr.left>=sr.left-1 && tr.right<=sr.right+1 && tr.top>=sr.top-1 && tr.bottom<=sr.bottom+1 &&
              matches(tr,sr,x,y,w,h) && matches(br,mr,x,y,w,h);
          }) && Math.abs(mr.width/mr.height-sr.width/sr.height)<0.03 &&
          [...app.activeInstances.values()].every(i=>i.loads===1);
        }""",n)

    def check_smart_grid():
        initial=page.viewport_size
        page.set_viewport_size({"width":1960,"height":920})
        for subs,columns in ((4,4),(6,3),(10,5)):
            n=subs+2
            ids=list(range(1,n+1))
            open_rooms(n,2,{"activeTab":"layout","watchingIds":ids,"savedRooms":[],
                "notifyAllFollowing":False,"notifyDesktop":False,"notifySound":False,
                "director":{"mode":"multi","mains":[1,2],"order":ids,"scroll":True,
                            "layoutByCount":{"2":{"mode":"horizontal"}}}})
            verify_smart_grid(n)
            assert evaluate("""() => {
              const boxes=app.directorBoxes();
              return Object.keys(boxes).filter(id=>Number(id)>=3 && boxes[id][1]===boxes[3][1]).length;
            }""")==columns
        print("Smart grid 2+4, 2+6, 2+10, stage/preview: passed",flush=True)
        evaluate("""() => {
          const slider=document.querySelector('[data-main-ratio]');
          slider.value=85; slider.dispatchEvent(new Event('input',{bubbles:true}));
          slider.dispatchEvent(new Event('change',{bubbles:true}));
        }""")
        assert evaluate("app.director.ratioByCount['2/10']") == 85
        verify_smart_grid(12)
        for viewport in ({"width":1000,"height":720},{"width":1960,"height":920}):
            page.set_viewport_size(viewport)
            page.wait_for_function("""() => {
                const stage=document.querySelector('#bw-grid'), map=document.querySelector('.bw-map');
                return Math.abs(map.clientWidth/map.clientHeight-stage.clientWidth/stage.clientHeight)<0.05;
            }""")
            verify_smart_grid(12)
        click('[data-do="ratio-auto"]')
        assert evaluate("!Object.hasOwn(app.director.ratioByCount,'2/10')")
        verify_smart_grid(12)
        click('[data-room-key="12"] [data-do="zoom"]')
        assert evaluate("document.querySelectorAll('#bw-grid [data-stage-slot]:not([hidden])').length") == 1
        click('[data-do="restore"]')
        verify_smart_grid(12)
        click('[data-thumb="11"]')
        click('[data-thumb="12"]')
        verify_smart_grid(12)
        click('[data-room-key="12"] [data-do="lock"]')
        assert evaluate("app.director.locked.includes(12)")
        verify_smart_grid(12)
        click('[data-room-key="12"] [data-do="lock"]')
        print("Smart grid resize, manual/auto ratio, zoom, swap and lock: passed",flush=True)
        page.set_viewport_size(initial)

    check_smart_grid()
    if layout_only:
        assert not errors, errors
        return
    open_rooms(0, 0)
    click('[data-main-tab="rooms"]')
    # IME preedit must survive input events and background sidebar refreshes.
    click('[data-room-sub="saved"]')
    page.focus("#bw-room-filter")
    assert evaluate("""() => {
      const input = document.activeElement;
      input.dispatchEvent(new CompositionEvent("compositionstart", {bubbles:true}));
      input.value = "mo";
      input.dispatchEvent(new InputEvent("input", {bubbles:true, isComposing:true}));
      return document.activeElement === input && document.querySelectorAll("[data-watch-room]").length === 12;
    }""")
    assert evaluate("""() => {
      const input = document.activeElement;
      app.renderSidebarContent();
      return document.activeElement === input && input.value === "mo";
    }""")
    evaluate("""() => {
      const input = document.activeElement;
      input.value = "模拟 2";
      input.dispatchEvent(new CompositionEvent("compositionend", {bubbles:true, data:input.value}));
    }""")
    assert page.locator("[data-watch-room]").count() == 1
    assert page.is_visible('[data-watch-room="2"]')
    page.fill("#bw-room-filter", "12")
    assert page.is_visible('[data-watch-room="12"]')
    page.fill("#bw-room-filter", "")
    assert page.locator("[data-watch-room]").count() == 12
    click('[data-room-sub="following"]')
    # The first short page should trigger a real IntersectionObserver without a click.
    page.wait_for_function("pages.length === 2 && document.querySelector('.bw-follow-footer button').textContent === '重试'")
    assert page.locator("[data-toggle-follow]").count() == 1
    click(".bw-follow-footer button")
    page.wait_for_function("document.querySelector('.bw-follow-footer span').textContent.includes('已到底')")
    assert evaluate("pages") == [1, 2, 2]
    assert page.locator("[data-toggle-follow]").count() == 2
    click('[data-toggle-follow="2"]')
    assert evaluate("app.state.watchingIds") == [2]
    assert evaluate("pages") == [1, 2, 2]
    # Test both a redrawn header and a fresh view. Each click starts exactly one sequence.
    for refresh_count in (1, 2):
        click('[data-room-sub="following"]')
        page.wait_for_function("document.querySelector('.bw-follow-footer span').textContent.includes('已到底')")
        assert evaluate("pages") == [1, 2, 2] + [1, 2] * refresh_count, evaluate("pages")
        assert page.locator("[data-toggle-follow]").count() == 2

    open_rooms(2, 2)
    click('[data-main-tab="danmaku"]')
    page.wait_for_function("app.activeInstances.get(1).ws && app.activeInstances.get(2).ws")
    evaluate("""async () => {
      const meta = [];
      meta[15] = {extra:{id_str:"same"}};
      const body = new TextEncoder().encode(JSON.stringify({cmd:"DANMU_MSG",info:[meta,"sample"]}));
      const bytes = new Uint8Array(body.length + 16);
      const view = new DataView(bytes.buffer);
      view.setUint32(0, bytes.length);
      view.setUint16(4, 16);
      view.setUint32(8, 5);
      bytes.set(body, 16);
      for (const id of [1,1,2]) {
        await app.activeInstances.get(id).ws.onmessage({data:bytes.buffer});
      }
    }""")
    page.wait_for_selector("#bw-dm-list .bw-dm-text")
    assert page.locator("#bw-dm-list .bw-dm-text").all_text_contents() == ["sample"]
    click('[data-dm-scope="all"]')
    assert page.locator("#bw-dm-list .bw-dm-text").all_text_contents() == ["sample", "sample"]
    click("#bw-dm-sc-toggle")
    assert page.locator("#bw-dm-list .bw-dm-text").count() == 0
    page.select_option("#bw-dm-send-room-select", "1")
    page.fill("#bw-dm-input", "offline draft")
    evaluate("void app.handleStreamDisconnectOrError(1, 'offline test')")
    page.wait_for_function("app.activeInstances.get(1).timers.has('backoff')")
    assert page.is_disabled("#bw-dm-send")
    page.press("#bw-dm-input", "Enter")
    assert evaluate("posts") == 0
    assert evaluate("app.director.mains") == [1, 2]
    page.wait_for_function("app.activeInstances.get(1).loads === 2")
    assert evaluate("app.activeInstances.get(2).loads === 1")
    assert evaluate("""async () => {
      const inst = app.activeInstances.get(1);
      inst.reconnectAttempts = 5;
      await app.handleStreamDisconnectOrError(1, "test");
      if (inst.timers.has("backoff") || inst.loads !== 2) return false;
      // A late event from the failed decoder must not hide the manual retry.
      inst.video.dispatchEvent(new Event("playing"));
      if (inst.tipEl.style.display === "none") return false;
      inst.subEl.querySelector(".bw-btn-retry-live").click();
      return inst.loads === 3 && inst.reconnectAttempts === 0;
    }""")
    evaluate("app.clearInterruption(1)")
    assert page.is_enabled("#bw-dm-send")
    assert page.input_value("#bw-dm-input") == "offline draft"

    open_rooms(1, 1)
    assert evaluate("""() => {
      app.state.sidebarWidth = 421;
      app.saveState();
      app.state.sidebarWidth = 422;
      app.saveState();
      window.dispatchEvent(new Event("pagehide"));
      return saved.sidebarWidth === 422 && tasksAt(150) === 0;
    }""")
    open_rooms(1, 1, evaluate("window.saved"))
    assert evaluate("app.state.sidebarWidth === 422 && app.director.layoutByCount[2].mode === 'vertical'")
    assert evaluate("app.checkBalance()")
    assert evaluate("""() => {
      for (let i=0; i<6; i++) {
        app.state.notifyIntervalSec = i%2 ? 20 : 60;
        app.restartChecks();
        app.state.activeTab = "mixer";
        app.renderSidebarContent();
        if (tasksAt(80) !== 1) return false;
        app.state.activeTab = "layout";
        app.renderSidebarContent();
        if (tasksAt(80)) return false;
      }
      return visibilityListeners() === 1 && tasksAt(3500) === 1 &&
        tasksAt(60000) === 0 && tasksAt(20000) === 1;
    }""")
    assert evaluate("""() => {
      for(let i=0; i<6; i++) app.showInAppLiveBanner({uname:"demo",title:"test"});
      const cards = document.querySelectorAll(".bw-live-alert-card");
      if (cards.length !== 4 || tasksAt(12000) !== 4) return false;
      cards[0].querySelector("[data-alert-dismiss]").click();
      return tasksAt(12000) === 3;
    }""")
    assert evaluate("""async () => {
      // Simulate a late HLS library load while the room is being switched.
      const inst = app.activeInstances.get(1);
      let probed = false;
      window.Hls = {isSupported() { probed = true; return false; }};
      const pending = app.startHlsPlayback(inst.video, "", "", inst.tipEl, inst.subEl, inst);
      inst.loadSeq = (inst.loadSeq || 0) + 1;
      await pending;
      delete window.Hls;
      return !probed;
    }""")
    assert evaluate("""async () => {
      const timers = app.activeInstances.get(1).timers;
      const waiting = timers.wait("stream", 12500);
      timers.every("heartbeat", 30000, () => {});
      app.state.autoLevel = true;
      app.syncMixTimer();
      app.syncMixTimer();
      if (tasksAt(100) !== 1) return false;
      app.removeWatchingRoom(1);
      return !tasksAt(30000) && !tasksAt(12500) && !tasksAt(100) && !await waiting;
    }""")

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
    page.select_option("#bw-dm-room-select", "3")
    target = page.locator("#bw-dm-send-room-select option:checked")
    assert "跟随" in target.text_content() and "(3)" in target.text_content()
    assert page.is_enabled("#bw-dm-send")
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
    # Grid edits seed the first canvas. Later changes belong to one mode only.
    open_rooms(2, 2)
    click('[data-arrange="horizontal"]')
    click('[data-do="grid"]')
    assert evaluate("app.director.mode") == "grid"
    original = evaluate("app.directorBoxes()")
    def resize_tile(dx, dy):
        grip = page.locator('[data-stage-slot="1"] .bw-size').bounding_box()
        x, y = grip["x"] + 8, grip["y"] + 8
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=4)
        page.mouse.up()

    # The grip may be on the outermost edge. Keep the release inside both browsers.
    resize_tile(-60, -50)
    grid = evaluate("app.directorBoxes()")
    assert grid != original
    click('[data-do="canvas"]')
    assert evaluate("app.director.mode") == "canvas"
    assert evaluate("app.directorBoxes()") == grid
    resize_tile(-80, -60)
    canvas = evaluate("app.directorBoxes()")
    assert canvas != grid and canvas["2"] == grid["2"]
    click('[data-do="multi"]')
    check([1, 2], 2)
    click('[data-do="grid"]')
    assert evaluate("app.directorBoxes()") == grid
    click('[data-do="canvas"]')
    assert evaluate("app.directorBoxes()") == canvas
    evaluate("window.dispatchEvent(new Event('pagehide'))")
    open_rooms(0, 0, evaluate("window.saved"))
    assert evaluate("app.directorBoxes()") == canvas
    click('[data-do="grid"]')
    assert evaluate("app.directorBoxes()") == grid
    click('[data-do="multi"]')
    check([1, 2], 2)
    assert evaluate("getComputedStyle(document.querySelector('[data-stage-slot]')).position") == "absolute"
    click('[data-preset-id="auto"]')
    assert evaluate("getComputedStyle(document.querySelector('#bw-grid')).display") == "grid"
    click('[data-do="multi"]')
    check([1, 2], 2)

    for dock in ["right", "top", "bottom", "left"]:
        click(f'[data-set-dock="{dock}"]')
        assert page.get_attribute("#bw-app", "data-dock") == dock
    click("#bw-btn-collapse")
    assert page.get_attribute("#bw-app", "data-collapsed") == "1"
    click('[data-main-tab="rooms"]')
    assert page.get_attribute("#bw-app", "data-collapsed") == "0"
    for tab, selector in [("add", "#bw-add-room-input"), ("alerts", "#bw-alert-clear"),
                          ("quick", "[data-quick-sub=vod]"), ("saved", "#bw-room-filter")]:
        click(f'[data-room-sub="{tab}"]')
        page.wait_for_selector(selector)
    click('[data-room-sub="quick"]')
    click('[data-quick-sub="vod"]')
    page.wait_for_selector("#bw-vod-search-input")
    click('[data-quick-sub="rooms"]')
    assert page.locator("[data-qk-close]").count() == 2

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
    check_live_recovery(page)
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=["chrome", "firefox"], default="chrome")
    parser.add_argument("--headed", action="store_true", help="Show an isolated browser test window")
    parser.add_argument("--slow-mo", type=int, default=0, metavar="MS", help="Slow browser actions for observation")
    parser.add_argument("--layout-only", action="store_true", help="Run the smart-grid layout scenarios only")
    parser.add_argument("--hold", type=int, default=0, metavar="SECONDS", help="Keep a headed result visible briefly")
    args = parser.parse_args()
    if args.slow_mo < 0 or not 0 <= args.hold <= 120:
        parser.error("invalid observation delay")
    with sync_playwright() as playwright:
        options={"headless":not args.headed,"slow_mo":args.slow_mo}
        if args.browser == "firefox":
            browser = playwright.firefox.launch(**options)
        else:
            browser = playwright.chromium.launch(channel="chrome", **options)
        try:
            page=browser.new_page(viewport={"width": 1440, "height": 810}, offline=True)
            run(page,layout_only=args.layout_only)
            if args.headed and args.hold:
                print("Keeping the test window visible for",args.hold,"seconds",flush=True)
                page.wait_for_timeout(args.hold*1000)
        finally:
            browser.close()
        print(f"Director regression checks passed ({args.browser})")
