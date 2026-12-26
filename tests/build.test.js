import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildScript, checkOutput } from "../scripts/build.js";

test("发布文件可重复构建，保留版本头、模块标记和中文注释", async () => {
  const text = await buildScript();
  const header = (await readFile("src/metadata.txt", "utf8")).trim().replaceAll("\r\n","\n");
  assert.ok(text.startsWith(header + "\n"));
  assert.equal(text.match(/==UserScript==/g).length, 1);
  assert.match(header, /@run-at\s+document-start/);
  for (const key of ["updateURL", "downloadURL"]) {
    assert.ok(header.split("\n").some(line => line.includes("@" + key) && line.endsWith("/main/BWatch.js")));
  }
  assert.ok(text.includes("src/layout/arrange.js"));
  for (const source of ["src/layout/stage.js", "src/scenes/session.js", "src/ui/shell.js",
    "src/ui/rooms/add.js", "src/styles/stage.css"]) {
    assert.ok(text.includes(source), source);
  }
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
