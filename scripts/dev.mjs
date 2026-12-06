import { createServer } from "node:http";
import { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);

export function openLocalDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  const migrations = new URL("drizzle/", root);
  for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  return {
    prepare(query) {
      const statement = sqlite.prepare(query);
      const bind = (...values) => ({
        bind,
        async first(column) {
          const item = statement.get(...values) ?? null;
          return column ? item?.[column] ?? null : item;
        },
        async run() { return statement.run(...values); },
        execute() { return statement.run(...values); }
      });
      return bind();
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const result = statements.map(statement => statement.execute());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  execFileSync(process.execPath, ["scripts/build.mjs"], { stdio: "inherit" });
  const { default: worker } = await import("../dist/server/index.js");
  const DB = openLocalDatabase();
  const config = process.argv.slice(2);
  const arg = name => config[config.indexOf(name) + 1];
  const port = Number(process.env.PORT || (config.includes("--port") && arg("--port")) || 4173);
  const host = process.env.HOST || (config.includes("--host") && arg("--host")) || "0.0.0.0";
  const previewScript = `<script>
    const originalFetch = window.fetch.bind(window);
    const slot = new URL(location.href).searchParams.get("preview") === "2" ? "2" : "1";
    window.fetch = (url, init = {}) => {
      if (typeof url !== "string" || !url.startsWith("/api/")) return originalFetch(url, init);
      const headers = new Headers(init.headers);
      headers.set("X-Local-Player", slot);
      return originalFetch(url, { ...init, headers });
    };
  </script>`;
  createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://" + req.headers.host);
      const headers = new Headers(req.headers);
      headers.set("oai-authenticated-user-id", req.headers["x-local-player"] === "2" ? "local-guest" : "local-host");
      const options = { method: req.method, headers };
      if (req.method === "POST" || req.method === "PUT") {
        options.body = Readable.toWeb(req);
        options.duplex = "half";
      }
      const response = await worker.fetch(new Request(url, options), { DB });
      const responseHeaders = Object.fromEntries(response.headers);
      res.writeHead(response.status, responseHeaders);
      if (url.pathname === "/" || url.pathname === "/index.html") {
        res.end((await response.text()).replace("</head>", previewScript + "</head>"));
      } else res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  }).listen(port, host, () => console.log("Game preview listening on " + host + ":" + port));
}
