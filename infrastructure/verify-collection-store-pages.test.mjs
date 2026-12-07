import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { storePages, verifyStorePages } from "./verify-collection-store-pages.mjs";

async function withServer(handler, run) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("all public store pages work without cookies or authentication", async () => {
  const visited = [];
  await withServer((request, response) => {
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers.authorization, undefined);
    visited.push(request.url);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<h1>${storePages.get(request.url)}</h1>`);
  }, verifyStorePages);
  assert.deepEqual(visited, [...storePages.keys()]);
});

for (const status of [404, 401, 503]) {
  test(`rejects unavailable store page (${status})`, async () => {
    await withServer((_, response) => {
      response.writeHead(status, { "content-type": "text/html" });
      response.end("unavailable");
    }, (url) => assert.rejects(verifyStorePages(url), /expected public HTML/));
  });
}

test("rejects login redirects", async () => {
  await withServer((_, response) => {
    response.writeHead(302, { location: "/login" });
    response.end();
  }, (url) => assert.rejects(verifyStorePages(url)));
});

test("rejects a generic HTTP 200 page instead of the deletion page", async () => {
  await withServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<h1>Sign in</h1>");
  }, (url) => assert.rejects(verifyStorePages(url), /missing required content/));
});
