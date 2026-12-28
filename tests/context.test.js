import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { snapshot, verifySnapshot } from "../scripts/context.js";

const state = { revision: "abcdef0", changed: true };
const read = path => readFileSync(path, "utf8");
const make = (options = {}) => snapshot("layout", { ...state, read, ...options });
const layoutFiles = ["src/layout/arrange.js", "src/layout/geometry.js", "src/layout/stage.js",
  "src/ui/director.js", "tests/layout.test.js"];
const edit = transform => path => ["src/ui/director.js", "src/layout/stage.js"].includes(path)
  ? transform(read(path)) : read(path);

test("第五阶段资料包含对应行为断言，排除解码库、分片请求与真实播放地址", () => {
  for (const [name, symbols] of [
    ["live-player", ["handleStreamDisconnectOrError", "startStreamWatchdog", "destroyMediaEngine"]],
    ["vod-player", ["releaseRuntime", "prepareTimeline", "flushProgress"]],
    ["mixer", ["priorityIds", "updateMixer", "setMixDb", "updateGainBadge"]],
    ["audio", ["getMixBus", "applyRoomAudioState", "ensureWebAudioChain", "checkNativeVolume", "checkMixSources"]],
  ]) {
    const text = snapshot(name, { ...state, read });
    for (const key of [...symbols, "assert."]) assert.ok(text.includes(key), name + " " + key);
    assert.ok(!/src\/main\.js|GM_xmlhttpRequest|XMLHttpRequest|gmFetchBuffer|cdn\.jsdelivr|document\.cookie/.test(text));
    assert.ok(Array.from(text).length <= 12000);
  }
});

test("第四阶段资料区分导播、场景数据、历史与侧栏，不需要入口和播放器", () => {
  for (const [name, symbols] of [
    ["director", ["syncDirector", "resizeGrid", "canvasBox"]],
    ["scenes", ["captureScene", "scenePlan", "restoreSceneLayout"]],
    ["scene-history", ["switchScene", "confirmScene", "session.previous"]],
    ["sidebar", ["resizeSidebar", "applyShellDockClasses", "disposeFollowing"]],
  ]) {
    const text = snapshot(name, { ...state, read });
    for (const symbol of [...symbols, "assert."]) assert.ok(text.includes(symbol), name + " " + symbol);
    assert.ok(!/src\/main\.js|function startHlsPlayback|document\.cookie|function updateMixer/.test(text));
    assert.ok(Array.from(text).length <= 12000);
  }
});

test("第三阶段资料按问题取材，排除账号与请求正文", () => {
  for (const [name, symbol] of [
    ["api","safeFetchJson"], ["following","createFollowingPager"],
    ["rooms","handleWatchedRoomOffline"], ["monitor","checkLiveStatusChanges"],
    ["danmaku","isDuplicateDanmaku"], ["composer","sendLiveDanmaku"],
    ["socket","parseWsBuffer"],
  ]) {
    const text = snapshot(name, { ...state, read });
    assert.ok(text.includes(symbol) && text.includes("assert."), name);
    assert.ok(!/document\.cookie|bili_jct|src\/api\/chat.js|src\/api\/navigation.js|function updateMixer/.test(text));
    assert.ok(Array.from(text).length <= 12000);
  }
});

test("第二阶段资料按职责隔离，不读取本地数据", () => {
  for (const [name, fn, check] of [
    ["config", "createState", "pairDirection"],
    ["storage", "createSettingsStore", "store.flush()"],
    ["vod-storage", "createVodStorage", "loadVodProgressSec"],
    ["timers", "createTimers", "restartMonitor"],
  ]) {
    const text = snapshot(name, { ...state, read });
    assert.ok(text.includes("export function " + fn), name);
    assert.ok(text.includes(check) && text.includes("assert."), name);
    assert.ok(!text.includes("function packSlots") && !text.includes("function updateMixer"));
    assert.ok(Array.from(text).length <= 12000);
  }
});

test("只读布局白名单，标出状态、代码与未验证范围", () => {
  const paths = new Set();
  const md = make({read: path => { paths.add(path); return read(path); }});
  assert.deepEqual([...paths].sort(), layoutFiles);
  for (const key of ["abcdef0", "有本地修改", "packSlots", "layoutColumns", "data-align",
    "dataset.align", "setMainLayout", "placeSlot", "assert.deepEqual", "未运行"]) {
    assert.ok(md.includes(key), key);
  }
  assert.ok(!md.includes("function updateMixer"));
  assert.ok(Array.from(md).length <= 12000);
  assert.throws(() => snapshot("../.local/HANDOFF", state), /支持/);
  assert.throws(() => snapshot("constructor", state), /支持/);
});

test("按完整片段收缩，预算不足时拒绝导出", () => {
  const smaller = make({limit: Array.from(make()).length - 1});
  assert.ok(smaller.includes("已省略"));
  assert.ok(smaller.includes("function packSlots"));
  assert.ok(smaller.length < make().length);
  for (const limit of [300, -1, NaN, 4.5]) assert.throws(() => make({limit}), /上限/);
});

test("必要函数缺失或重名时不猜测", () => {
  assert.throws(() => make({read: edit(s => s.replace("function setMainLayout", "function changed"))}), /setMainLayout/);
  assert.throws(() => make({read: edit(s => s + "\nfunction other() {\n  function placeSlot() {}\n}")}), /placeSlot/);
  assert.throws(() => make({read: edit(s => s + "\nfunction other() {\nfunction placeSlot() {}\n}")}), /placeSlot/);
  assert.throws(() => make({read: edit(s => s.replace("data-align=", "data-missing="))}), /data-align/);
});

test("被注释掉的代码不能作为实现或断言证据", () => {
  const mask = fn => path => fn(read(path), path);
  assert.throws(() => make({read: mask((s,p) => p.startsWith("tests/") ?
    s.replace("assert.deepEqual(boxes.vod", "// assert.deepEqual(boxes.vod") : s)}), /boxes.vod/);
  assert.throws(() => make({read: mask((s,p) => p.endsWith("arrange.js") ?
    "/*\n" + s.replaceAll("*/", "  ") + "\n*/" : s)}), /layoutColumns/);
});

test("隐私检查不回显原值，忽略未选中的注释", () => {
  const examples = ["SESSDATA=sample-only", "token: 'sample-only'", "Cookie: sample-only",
    "C:\\Users\\sample-only\\notes", "/home/sample-only/file", "room_id: 12345678", "uname: 'sample-only'",
    "https://live.bilibili.com/12345678", "example@sample.invalid", "房间号: 12345", "主播: 'test-only'",
    "主播：测试用户", "api_token: sample-only", "room_id=12", "uname: test-only"];
  for (const value of examples) {
    const inject = s => s.replace("el.style.left =", "// " + value + "\n    el.style.left =");
    assert.throws(() => make({read: edit(inject)}), error =>
      error.message.includes("敏感") && !error.message.includes(value));
    assert.equal(make({read: edit(s => s + "\n// " + value)}), make());
  }
});

test("只在隔离副本生成资料，检查过期、超限、私密信息和目录越界", t => {
  mkdirSync(".local", { recursive: true });
  const dir = mkdtempSync(".local/context-test-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const sub of ["scripts", "src/layout", "src/ui", "tests", ".local"]) mkdirSync(join(dir, sub), {recursive: true});
  for (const file of ["scripts/context.js", "scripts/modules.js", ...layoutFiles]) {
    copyFileSync(file, join(dir, file));
  }
  const run = (...args) => spawnSync(process.execPath, ["scripts/context.js", ...args], {cwd: dir, encoding: "utf8"});
  const output = join(dir, ".local/context-layout.md");
  writeFileSync(join(dir, ".local/HANDOFF.md"), "local-only");
  assert.notEqual(run("../../other").status, 0);
  assert.notEqual(run("layout", "--limit", "70").status, 0);
  assert.equal(existsSync(output), false);
  const generated = run("layout");
  assert.equal(generated.status, 0, generated.stderr);
  assert.equal(run("layout", "--check").status, 0);
  const original = read(output);
  assert.ok(!original.includes("local-only"));
  const source = "src/layout/arrange.js";
  writeFileSync(join(dir, source), read(source) + "\n// changed");
  assert.match(run("layout", "--check").stderr, /过期/);
  writeFileSync(join(dir, source), read(source) + "\n// SESSDATA=sample-only");
  const blocked = run("layout");
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /敏感/);
  assert.ok(!blocked.stderr.includes("sample-only"));
  assert.equal(read(output), original);
  assert.equal(existsSync(join(dir, "BWatch.js")), false);
});

test("旧版本、未提交内容变更、手动修改都会使快照校验失败", () => {
  const current = make();
  verifySnapshot(current, make());
  for (const stale of [make({revision:"def4567"}), make({changed:false}),
    make({read: edit(s => s.replace("width: stage?.clientWidth", "width: 1200 || stage?.clientWidth"))}),
    current + "old"]) {
    assert.throws(() => verifySnapshot(stale, current), /过期/);
  }
});
