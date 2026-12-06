import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const publicDir = new URL("../public/", import.meta.url);
const pages = new URL("../dist/pages/", import.meta.url);
const backend = "https://planovyi-osmotr-arcade.selectprimrose32.chatgpt.site";
await mkdir(pages, { recursive: true });
await cp(publicDir, pages, { recursive: true });

const index = new URL("index.html", pages);
const html = (await readFile(index, "utf8"))
  .replace("</head>", '<meta name="arena-api" content="' + backend + '">\n</head>');
await writeFile(index, html);
await writeFile(new URL(".nojekyll", pages), "");
