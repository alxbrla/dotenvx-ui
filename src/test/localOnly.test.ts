import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createApp, listenLocally } from "../ui/server.js";

let dir: string;
let file: string;
let server: http.Server;
let port: number;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "dotenvx-ui-local-only-"));
  file = join(dir, ".env");
  writeFileSync(file, "FOO=bar\n");
  await new Promise<void>((resolve) => {
    server = listenLocally(createApp(dir), 0, resolve);
  });
  port = (server.address() as AddressInfo).port;
});

after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

function send(
  headers: Record<string, string>,
  { method = "GET", path = "/api/files", body = "" } = {},
): Promise<{ status: number | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        let received = "";
        res.on("data", (chunk) => {
          received += chunk;
        });
        res.on("end", () =>
          resolve({ status: res.statusCode, body: received }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("listens on the loopback address only", () => {
  assert.equal((server.address() as AddressInfo).address, "127.0.0.1");
});

for (const name of ["localhost", "127.0.0.1"]) {
  test(`accepts requests addressed to ${name}`, async () => {
    const host = `${name}:${port}`;
    assert.equal((await send({ host })).status, 200);
    assert.equal((await send({ host, origin: `http://${host}` })).status, 200);
  });
}

test("rejects a foreign Host without leaking content", async () => {
  for (const host of [
    `example.com:${port}`,
    `localhost.example.com:${port}`,
    `localhost:${port + 1}`,
    "localhost",
  ]) {
    const res = await send({ host });
    assert.equal(res.status, 403, host);
    assert.ok(!res.body.includes("FOO"));
  }
});

test("rejects a foreign Host on the UI pages", async () => {
  const res = await send({ host: `example.com:${port}` }, { path: "/" });
  assert.equal(res.status, 403);
});

test("rejects a foreign Origin", async () => {
  for (const origin of [
    "https://example.com",
    `https://localhost:${port}`,
    `http://localhost:${port + 1}`,
    "null",
  ]) {
    const res = await send({ host: `localhost:${port}`, origin });
    assert.equal(res.status, 403, origin);
  }
});

test("a rejected write leaves the file untouched", async () => {
  const res = await send(
    {
      host: `localhost:${port}`,
      origin: "https://example.com",
      "content-type": "application/json",
    },
    {
      method: "PUT",
      path: "/api/key",
      body: JSON.stringify({ path: file, key: "FOO", value: "changed" }),
    },
  );
  assert.equal(res.status, 403);
  assert.equal(readFileSync(file, "utf8"), "FOO=bar\n");
});
