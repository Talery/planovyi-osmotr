import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const publicDir = new URL("../public/", import.meta.url);
const pages = new URL("../dist/pages/", import.meta.url);
const backend = "https://planovyi-osmotr-arcade.selectprimrose32.chatgpt.site";
await mkdir(pages, { recursive: true });
await cp(publicDir, pages, { recursive: true });

for (const entry of ["index.html", "wrestling.html"]) {
  const path = new URL(entry, pages);
  const html = (await readFile(path, "utf8"))
    .replace("</head>", '<meta name="arena-api" content="' + backend + '">\n</head>');
  await writeFile(path, html);
}
await writeFile(new URL(".nojekyll", pages), "");
