import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { modules } from "../scripts/modules.js";

test("维护入口的链接、命令、函数和导出索引没有过期", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  // 仅检查现行手册，历次计划里的文件名和命令属于当时的版本。
  const manuals = readdirSync("docs").filter(name => name.endsWith(".md")).map(name => "docs/" + name);
  for (const file of ["README.md", "AGENTS.md", ...manuals]) {
    const text = readFileSync(file, "utf8");
    for (const [, path] of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      if (!path.includes("://")) assert.ok(existsSync(resolve(dirname(file), path)), path);
    }
    for (const [, cmd] of text.matchAll(/npm run ([\w:-]+)/g)) assert.ok(scripts[cmd], cmd);
    for (const [, name] of text.matchAll(/npm run context -- ([\w-]+)/g)) {
      assert.ok(Object.hasOwn(modules, name), file + " 未登记的导出 " + name);
    }
    for (const [, path] of text.matchAll(/(?:node --test|python) (tests\/[\w./-]+)/g)) {
      assert.ok(existsSync(path), file + " " + path);
    }
  }
  const guide = readFileSync("AGENTS.md", "utf8");
  const commands = new Set(Array.from(guide.matchAll(/npm run context -- ([\w-]+)/g), m => m[1]));
  assert.deepEqual(commands, new Set(Object.keys(modules)));
  for (const row of guide.split("\n")) {
    const file = row.match(/\]\((src\/[\w./-]+\.js)\)/)?.[1] || "src/main.js";
    for (const [, name] of row.matchAll(/`(\w+)\(\)`/g)) {
      assert.ok(readFileSync(file,"utf8").includes("function " + name + "("), file + " " + name);
    }
  }
  for (const item of Object.values(modules)) {
    assert.ok(existsSync(item.tests.split(" ").at(-1)));
    for (const part of item.parts) assert.ok(existsSync(part.file), part.file);
  }
});
