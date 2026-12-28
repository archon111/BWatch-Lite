import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { Script } from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = new URL("../BWatch.js", import.meta.url);

export async function buildScript() {
  const header = (await readFile(new URL("../src/metadata.txt", import.meta.url), "utf8"))
    .trim().replaceAll("\r\n", "\n");
  if (!header.startsWith("// ==UserScript==\n") || !header.endsWith("// ==/UserScript==")) {
    throw Error("油猴脚本头不完整");
  }
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["src/main.js"],
    bundle: true,
    format: "iife",
    platform: "browser",
    loader: { ".css": "text" },
    minify: false,
    charset: "utf8",
    legalComments: "inline",
    banner: { js: header },
    write: false,
  });
  const text = result.outputFiles[0].text;
  if (result.outputFiles.length !== 1 || !text.startsWith(header + "\n") ||
      text.split("// ==UserScript==").length !== 2) throw Error("期望带唯一脚本头的单文件");
  new Script(text, { filename: "BWatch.js" });
  return text;
}

export function checkOutput(current, expected) {
  if (current.replaceAll("\r\n", "\n") !== expected) {
    throw Error("BWatch.js 与源码不一致。先备份临时修改并移回 src/，再执行 npm run build。");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = await buildScript();
  if (process.argv.includes("--check")) {
    checkOutput(await readFile(output, "utf8"), text);
    console.log("BWatch.js 与源码一致");
  } else {
    await writeFile(output, text);
    console.log("已构建 BWatch.js");
  }
}
