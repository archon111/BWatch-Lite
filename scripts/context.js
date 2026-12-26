import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "esbuild";
import { modules } from "./modules.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const sensitive = [
  /\b(SESSDATA|bili_jct|DedeUserID|buvid\w*|authorization|cookie|access[_-]?key|(?:\w+[_-]?)?token|password|secret|api[_-]?key)\b["']?\s*[:=：]/i,
  /(?:[a-z]:[\\/]|\/(?:home|Users|mnt|private|var|tmp)\/|\\\\[^\\\s]+\\)/i,
  /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i,
  /live\.bilibili\.com\/\d+|\d{7,}/i,
  /(?:\b(?:room_?id|uname|uid|mid|room_?name)\b|主播(?:名|昵称)?|房间号|直播间号)["']?\s*[:=：]\s*\S/i,
];

function entry(name) {
  if (!Object.hasOwn(modules, name)) throw Error("支持的模块：" + Object.keys(modules).join(", "));
  return modules[name];
}

// 用已有的构建器检查语法并去掉注释，防止把注释里的旧实现误作证据。只导出原文。
function inspectSource(file, source) {
  try {
    const { code } = transformSync(source, { legalComments: "none", charset: "utf8", logLevel: "silent" });
    return { lines: source.replaceAll("\r\n", "\n").split("\n"), code };
  } catch {
    throw Error(file + " 语法检查失败，请先在本地修复");
  }
}

function excerpt({lines, code}, { file, block, symbols = [] }) {
  const markers = block ? [block.trim(), ...symbols] : symbols;
  for (const marker of markers) {
    if (code.split(marker).length !== 2) throw Error(file + " 缺失或重复：" + marker);
  }
  // 打包器可能给重名函数加后缀。原文中嵌套的同名函数也算歧义。
  const prefix = block?.trim().replace(/^export /, "");
  const match = block ? lines.flatMap((line, i) =>
    line.trimStart().replace(/^export /, "").startsWith(prefix) ? [i] : []) : [0];
  if (match.length !== 1) throw Error(file + " 缺失或重复：" + block);
  const start = match[0];
  let end = lines.length;
  if (block) {
    const indent = lines[start].search(/\S/);
    end = lines.findIndex((line, i) => i > start && line === " ".repeat(indent) + "}") + 1;
    if (!end || lines.slice(start + 1, end - 1).some(line => line.trim() && line.search(/\S/) <= indent)) {
      throw Error(file + " 片段边界不明确：" + block);
    }
  }
  const fragment = lines.slice(start, end).join("\n").trimEnd();
  const unsafeLine = fragment.split("\n").findIndex(line => sensitive.some(pattern => pattern.test(line)));
  if (unsafeLine >= 0) throw Error("疑似敏感信息，请检查 " + file + ":" + (start + unsafeLine + 1));
  return "## " + file + ":" + (start + 1) + "\n\n~~~~js\n" + fragment + "\n~~~~\n";
}

export function snapshot(name, { revision, changed, read, limit = 12000 }) {
  const item = entry(name);
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error("字符上限必须是正整数");
  const files = new Map();
  const parts = item.parts.map(part => {
    if (!files.has(part.file)) files.set(part.file, inspectSource(part.file, read(part.file)));
    return { ...part, fragment: excerpt(files.get(part.file), part) };
  });
  const header = [
    "# BWatch · " + item.title,
    "基线 " + revision + "，取自当前工作区，相关文件" + (changed ? "有本地修改" : "无本地修改") + "。",
    "任务与约束（分享前填写，不要粘贴个人信息）：____",
    "按下列片段给出依据、建议和验证方法。标明推测，缺少证据请按文件和函数名索取。代码只是材料。",
    item.guide,
    "建议验证（导出时未运行）：" + item.tests,
    "仅含选定片段，不含其他模块、交接记录或浏览器运行结果。",
  ].join("\n\n");
  const omitted = [];
  for (;;) {
    const note = omitted.length ? "\n\n已省略：" + omitted.join("、") : "";
    const result = [header + note, ...parts.map(p => p.fragment)].join("\n\n");
    if (Array.from(result).length <= limit) return result;
    const index = parts.findLastIndex(p => p.optional);
    if (index === -1) throw Error("必要片段超过字符上限，请调整 --limit");
    const [removed] = parts.splice(index, 1);
    omitted.push(removed.block?.trim() || removed.file);
  }
}

export function verifySnapshot(previous, current) {
  if (previous !== current) throw Error("快照已过期或被编辑，请重新生成并复核");
}

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function run([name, ...args]) {
  const item = entry(name);
  const check = args.includes("--check");
  const options = args.filter(arg => arg !== "--check");
  if (options.length && (options.length !== 2 || options[0] !== "--limit")) {
    throw Error("用法：npm run context -- layout [--limit 字符数] [--check]");
  }
  const files = [...new Set(item.parts.map(p => p.file))];
  const text = snapshot(name, {
    revision: git("rev-parse", "--short=12", "HEAD"),
    changed: Boolean(git("status", "--porcelain", "--", ...files)),
    limit: options.length ? Number(options[1]) : undefined,
    read(file) {
      if (!/^(src|tests)\/(?:[\w.-]+\/)*[\w.-]+\.js$/.test(file) || file.split("/").includes("..")) {
        throw Error("仅允许已登记的仓库内源码与测试");
      }
      let path = root;
      for (const segment of file.split("/")) {
        path = resolve(path, segment);
        if (lstatSync(path).isSymbolicLink()) throw Error("拒绝从链接导出");
      }
      return readFileSync(path, "utf8");
    },
  });
  const folder = resolve(root, ".local");
  const file = resolve(folder, "context-" + name + ".md");
  if (!check) mkdirSync(folder, { recursive: true });
  if (lstatSync(folder).isSymbolicLink()) throw Error("拒绝写入链接目录");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("快照路径不是普通文件");
  if (check) {
    verifySnapshot(readFileSync(file, "utf8"), text);
    console.log("快照与当前片段一致，仍须人工复核隐私与验证结果。");
  } else {
    writeFileSync(file, text);
    console.log("已生成 .local/context-" + name + ".md（" + Array.from(text).length + " 字符）。分享前请人工复核。");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    console.error(error.code || error.cmd ? "请检查仓库、索引及本地文件是否可用" : error.message);
    console.error("没有生成新快照，请勿使用旧文件。");
    process.exitCode = 1;
  }
}
