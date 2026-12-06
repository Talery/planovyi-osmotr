import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const publicDir = new URL("../public/", import.meta.url);
const pages = new URL("../dist/pages/", import.meta.url);
await mkdir(pages, { recursive: true });
await cp(publicDir, pages, {
  recursive: true,
  filter: source => !source.endsWith("/online.js")
});

const index = new URL("index.html", pages);
const html = (await readFile(index, "utf8"))
  .replace('<script src="online.js?v=4" defer></script>', "")
  .replace("</head>", "<style>#onlineButton,#profileButton{display:none!important}</style>\n</head>");
await writeFile(index, html);
await writeFile(new URL(".nojekyll", pages), "");
