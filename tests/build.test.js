import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { sep } from "node:path";
import { buildScript, checkOutput } from "../scripts/build.js";

test("发布文件可重复构建，保留版本头、模块标记和中文注释", async () => {
  const text = await buildScript();
  const header = (await readFile("src/metadata.txt", "utf8")).trim().replaceAll("\r\n","\n");
  assert.ok(text.startsWith(header + "\n"));
  assert.equal(text.match(/==UserScript==/g).length, 1);
  const fields = Array.from(header.matchAll(/^\/\/ @([\w-]+)[ \t]+(.+)$/gm));
  const values = key => fields.filter(m => m[1] === key).map(m => m[2]);
  const url = "https://raw.githubusercontent.com/archon111/BWatch-Lite/main/BWatch.js";
  assert.equal(values("version").length, 1);
  assert.deepEqual(values("run-at"), ["document-start"]);
  assert.deepEqual(values("match"), ["https://live.bilibili.com/*"]);
  assert.deepEqual(values("updateURL"), [url]);
  assert.deepEqual(values("downloadURL"), [url]);
  assert.deepEqual(values("grant").sort(), [
    "GM_getValue", "GM_notification", "GM_setValue", "GM_xmlhttpRequest", "unsafeWindow",
  ]);
  assert.ok(text.includes(".bw-grid.bw-directed"));
  assert.ok(text.includes("播放器实例管理"));
  assert.ok(!text.includes("断流重连 3 次"));
  assert.ok(text.includes("末行"));
  assert.ok(text.includes("function packSlots("));
  assert.ok(!text.includes("window.app ="));
  assert.equal(await buildScript(), text);
  const current = (await readFile("BWatch.js", "utf8")).replaceAll("\r\n","\n");
  checkOutput(current, text);
  assert.throws(() => checkOutput(current + "// 临时修改", text), /不一致/);
});

test("成品中每个源码模块都有可搜索的相对路径，排错入口只有一个定义", async () => {
  const text = await readFile("BWatch.js", "utf8");
  const paths = Array.from(text.matchAll(/^\s*\/\/(!?) (src\/[\w./-]+\.(?:js|css))\b/gm),
    ([, bang, file]) => bang + file);
  for (const file of await readdir("src", { recursive: true })) {
    if (!/\.(?:js|css)$/.test(file)) continue;
    const path = "src/" + file.split(sep).join("/");
    assert.equal(paths.filter(p => p === path).length, 1, path);
    if (file.endsWith(".js")) assert.ok(paths.includes("!" + path), "缺少 //! " + path);
  }

  const guide = await readFile("AGENTS.md", "utf8");
  const names = new Set(["layoutColumns", "packSlots", "placeSlot", "renderSidebarContent"]);
  for (const [, name] of guide.matchAll(/`(\w+)\(\)`/g)) names.add(name);
  const ambiguous = [...names].filter(name => text.split("function " + name + "(").length !== 2);
  assert.deepEqual(ambiguous, [], "成品中的函数缺失或重名");
});

test("导播测试入口仅在内存中构建，挂载点缺失或重复时停止", async () => {
  const { buildDirectorFixture } = await import("./build-director.js");
  const marker = "//! src/main.js | mount BWatch";
  await assert.rejects(buildDirectorFixture(""), /挂载点/);
  await assert.rejects(buildDirectorFixture(marker + "\n" + marker), /挂载点/);
  const fixture = await buildDirectorFixture();
  const release = await readFile("BWatch.js", "utf8");
  for (const token of ["window.app =", "restartChecks", "checkBalance("]) {
    assert.ok(fixture.includes(token), token);
    assert.ok(!release.includes(token), token);
  }
});
