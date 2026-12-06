import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const publicDir = new URL("../public/", import.meta.url);
const pages = new URL("../dist/pages/", import.meta.url);
await mkdir(pages, { recursive: true });
await cp(publicDir, pages, {
  recursive: true,
  filter: source => !source.endsWith("/online.js")
});

const index = new URL("index.html", pages);
const online = new URL("https://planovyi-osmotr-arcade.selectprimrose32.chatgpt.site/");
online.searchParams.set("online", "1");
const html = (await readFile(index, "utf8"))
  .replace(/<script src="online\.js(?:\?v=\d+)?" defer><\/script>/, "")
  .replace(/<button type="button" class="secondary" id="onlineButton" disabled>Онлайн<\/button>/,
    '<a class="secondary" id="onlineButton" href="' + online.href + '">Онлайн</a>')
  .replace("</head>", "<style>#profileButton{display:none!important}</style>\n</head>");
await writeFile(index, html);
await writeFile(new URL(".nojekyll", pages), "");
