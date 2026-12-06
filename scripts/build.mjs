import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const files = await readdir(root + "public");
const assets = Object.fromEntries(await Promise.all(files.sort().map(async file => [
  "/" + file, (await readFile(root + "public/" + file)).toString("base64")
])));
const worker = await readFile(root + "worker/index.js", "utf8");
const wrestling = await readFile(root + "worker/wrestling.js", "utf8");
await mkdir(root + "dist/server", { recursive: true });
await writeFile(root + "dist/server/index.js", "const assets = " + JSON.stringify(assets) + ";\n" + worker + "\n" + wrestling);
