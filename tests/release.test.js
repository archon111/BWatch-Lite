import { test } from "node:test";
import assert from "node:assert/strict";
import { releaseVersion } from "../scripts/release.js";

function script(version, body = "old()") {
  return ["// ==UserScript==", "// @version      " + version, "// ==/UserScript==", body, ""].join("\n");
}

test("成品相同、只有换行差异或重跑同一版本时不递增", () => {
  const old = script("3.17.0");
  assert.equal(releaseVersion(old, old), "3.17.0");
  assert.equal(releaseVersion(old.replaceAll("\n", "\r\n"), old), "3.17.0");
  assert.equal(releaseVersion(old, script("3.17.1", "changed()")), "3.17.1");
});

test("成品有变化且没有手动升级时，只递增补丁号", () => {
  const old = script("3.17.9");
  assert.equal(releaseVersion(old, script("3.17.9", "changed()")), "3.17.10");
  assert.equal(releaseVersion(old, old.replace("// @version", "// @description example\n// @version")), "3.17.10");
});

test("手动指定更高版本时保留，按数字比较并拒绝降级", () => {
  assert.equal(releaseVersion(script("3.9.12"), script("3.10.0")), "3.10.0");
  assert.equal(releaseVersion(script("3.17.1"), script("4.0.0", "changed()")), "4.0.0");
  assert.throws(() => releaseVersion(script("3.10.0"), script("3.9.99")), /降级/);
});

test("允许只提交源码或同时提交准确成品，拦下无法从源码重建的手改成品", () => {
  const old = script("3.17.0");
  const built = script("3.17.0", "newCode()");
  assert.equal(releaseVersion(old, built, old), "3.17.1");
  assert.equal(releaseVersion(old, built, built), "3.17.1");
  assert.throws(() => releaseVersion(old, built, script("3.17.0", "handEdit()")), /手改/);
});

test("只认脚本头中的唯一三段版本号，避免误改正文或生成非法版本", () => {
  const old = script("3.17.0");
  for (const bad of ["", "3.17", "3.17.01", "3.17.x", "3.17.0\n// @version 9.0.0"]) {
    assert.throws(() => releaseVersion(old, script(bad)), /版本/);
  }
  assert.throws(() => releaseVersion(old.replace("@version", "@name"), old), /版本/);
  assert.equal(releaseVersion(old, script("3.17.0", "// @version 9.0.0")), "3.17.1");
});
