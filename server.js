const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { analysisRoute } = require("./analysis/route");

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

createServer(async (request, response) => {
  const pathname = request.url.split("?")[0];
  if (pathname === "/api/story-analysis") {
    await analysisRoute(request, response);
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
}).listen(8000, "127.0.0.1", () => {
  console.log("StoryArchive: http://127.0.0.1:8000/index.html");
});
