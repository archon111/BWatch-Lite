import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { buildScript } from "./build.js";

// 仅处理本项目的三段式正式版本。脚本正文里的示例注释不能参与判断。
const versionLine = /^(\/\/[ \t]+@version[ \t]+)(.*)$/gm;
function versionOf(script) {
  const end = script.indexOf("// ==/UserScript==");
  const fields = Array.from(script.slice(0, end).matchAll(versionLine));
  const value = fields[0]?.[2].trim();
  if (end < 0 || fields.length !== 1 || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(value)) {
    throw Error("脚本头必须有唯一的三段式版本号，例如 3.17.0");
  }
  return value;
}

export function releaseVersion(previous, built, submitted = previous) {
  previous = previous.replaceAll("\r\n", "\n");
  submitted = submitted.replaceAll("\r\n", "\n");
  // 只提交源码时仍是上一版成品，同时提交成品时应当与构建结果一致。
  if (submitted !== previous && submitted !== built) {
    throw Error("本次提交的 BWatch.js 与源码不一致。请先核对手改内容并移回 src/。");
  }
  const old = versionOf(previous).split(".").map(BigInt);
  const version = versionOf(built);
  const next = version.split(".").map(BigInt);
  for (let i = 0; i < next.length; i++) {
    if (next[i] < old[i]) throw Error("禁止降级，请使用高于已发布版本的版本号");
    if (next[i] > old[i]) return version;
  }
  if (previous === built) return version;
  next[2] += 1n;
  return next.join(".");
}

// 工作流在临时检出目录中运行。正式构建仍由 npm run build 完成。
async function prepareRelease(before) {
  const base = before && !/^0+$/.test(before) ? before : "HEAD";
  if (base !== "HEAD" && !/^[0-9a-f]{40}$/.test(base)) throw Error("无效的发布基线");
  const previous = execFileSync("git", ["show", base + ":BWatch.js"], {
    encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  });
  const built = await buildScript();
  const submitted = await readFile(new URL("../BWatch.js", import.meta.url), "utf8");
  const version = releaseVersion(previous, built, submitted);
  if (version !== versionOf(built)) {
    const path = new URL("../src/metadata.txt", import.meta.url);
    const header = await readFile(path, "utf8");
    await writeFile(path, header.replace(versionLine, (_, prefix) => prefix + version));
  }
  console.log("待验证版本 " + version);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await prepareRelease(process.env.BEFORE_SHA);
}
