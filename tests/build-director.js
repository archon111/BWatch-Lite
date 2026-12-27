// 只给离线测试用的入口。在打包前组装，避免依赖成品中的缩进和变量重命名。
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const source = new URL("../src/", import.meta.url);
const marker = "//! src/main.js | mount BWatch";

export async function buildDirectorFixture(entry) {
  entry ??= await readFile(new URL("main.js", source), "utf8");
  if (entry.split(marker).length !== 2) throw Error("导播测试需要唯一的挂载点");
  const setup = await readFile(new URL("director-setup.js", import.meta.url), "utf8");
  const result = await build({
    stdin: {
      contents: entry.replace(marker, () => setup),
      resolveDir: fileURLToPath(source),
      sourcefile: "director-fixture.js",
    },
    bundle: true,
    format: "iife",
    loader: { ".css": "text" },
    charset: "utf8",
    write: false,
  });
  return result.outputFiles[0].text;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(await buildDirectorFixture());
}
