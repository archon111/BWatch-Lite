import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { modules } from "../scripts/modules.js";

test("维护入口的链接、命令、函数和导出索引没有过期", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  for (const file of ["README.md", "AGENTS.md", "docs/maintenance.md", "docs/state-and-timers.md",
    "docs/rooms-and-danmaku.md", "docs/director-and-scenes.md", "docs/player-and-audio.md"]) {
    const text = readFileSync(file, "utf8");
    for (const [, path] of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      if (!path.includes("://")) assert.ok(existsSync(resolve(dirname(file), path)), path);
    }
    for (const [, cmd] of text.matchAll(/npm run ([\w:-]+)/g)) assert.ok(scripts[cmd], cmd);
  }
  const guide = readFileSync("AGENTS.md", "utf8");
  for (const row of guide.split("\n")) {
    const file = row.match(/\]\((src\/[\w./-]+\.js)\)/)?.[1] || "src/main.js";
    for (const [, name] of row.matchAll(/`(\w+)\(\)`/g)) {
      assert.ok(readFileSync(file,"utf8").includes("function " + name + "("), file + " " + name);
    }
  }
  for (const [name, item] of Object.entries(modules)) {
    assert.ok(guide.includes("npm run context -- " + name));
    assert.ok(existsSync(item.tests.split(" ").at(-1)));
    for (const part of item.parts) assert.ok(existsSync(part.file), part.file);
  }
});
