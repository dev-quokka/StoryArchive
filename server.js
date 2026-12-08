const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { analysisRoute } = require("./analysis/route");
const { deploymentConfig, createDeployment } = require("./analysis/deployment");

const siteFiles = new Map([
  ["/index.html", "text/html"],
  ["/room.html", "text/html"],
  ["/site.css", "text/css"],
  ["/site.js", "text/javascript"],
  ["/chat.js", "text/javascript"],
  ["/room-fixture.js", "text/javascript"],
  ["/adapter-fixture.html", "text/html"],
  ["/adapter-fixture.js", "text/javascript"],
  ["/dom-debug.html", "text/html"],
  ["/dom-debug.js", "text/javascript"]
]);

const demoFiles = new Map([
  ["/", ["site/evaluation.html", "text/html; charset=utf-8"]],
  ["/extension-demo", ["site/extension-demo.html", "text/html; charset=utf-8"]],
  ["/evaluation.js", ["site/evaluation.js", "text/javascript; charset=utf-8"]],
  ...["room-edits", "room-positions", "room-timeline", "room-archive", "timeline-view"].map((name) =>
    ["/" + name + ".js", ["extension/" + name + ".js", "text/javascript; charset=utf-8"]])
]);

function buildServer({ deployment, analyzeInput } = {}) {
  return createServer(async (request, response) => {
    const pathname = request.url.split("?")[0];
    if (deployment) {
      response.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Content-Type-Options", "nosniff");
    }
    if (pathname === "/healthz" && request.method === "GET") {
      response.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("ok");
      return;
    }
    if (pathname === "/api/story-analysis") {
      await analysisRoute(request, response, { deployment, analyzeInput });
      return;
    }
    if (deployment) {
      const asset = request.method === "GET" && demoFiles.get(pathname);
      if (!asset) return response.writeHead(404).end("Not found");
      try {
        const file = await readFile(join(__dirname, asset[0]));
        response.writeHead(200, { "Content-Type": asset[1], "Cache-Control": "no-store" }).end(file);
      } catch {
        response.writeHead(500).end("Unable to read the demo page");
      }
      return;
    }
    if (pathname === "/") {
      response.writeHead(302, { Location: "/index.html" }).end();
      return;
    }

    const contentType = siteFiles.get(pathname);
    if (!contentType) {
      response.writeHead(404).end("Not found");
      return;
    }

    try {
      const file = await readFile(join(__dirname, "site", pathname.slice(1)));
      response.writeHead(200, { "Content-Type": `${contentType}; charset=utf-8` }).end(file);
    } catch (error) {
      console.error(error);
      response.writeHead(500).end("Unable to read the test page");
    }
  });
}

if (require.main === module) {
  const hosted = process.env.RENDER === "true" || process.env.STORY_DEPLOYMENT === "render";
  let config;
  let deployment;
  try {
    if (hosted) {
      config = deploymentConfig(process.env);
      try {
        deployment = createDeployment(config);
      } catch {
        throw new Error("SQLite 사용량 저장소를 열 수 없습니다. 영구 디스크 경로와 쓰기 권한을 확인해 주세요.");
      }
    }
    buildServer({ deployment }).listen(config?.port ?? 8000, hosted ? "0.0.0.0" : "127.0.0.1", () => {
      console.log(hosted ? "StoryArchive evaluation server ready" : "StoryArchive: http://127.0.0.1:8000/index.html");
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildServer };
