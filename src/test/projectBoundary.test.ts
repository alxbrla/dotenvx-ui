import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createApp, listenLocally } from "../ui/server.js";

const CONTENT = "FOO=bar\n";

let base: string;
let project: string;
let outside: string;
let server: Server;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "dotenvx-ui-boundary-")));
  project = join(base, "project");
  outside = join(base, "outside");
  mkdirSync(join(project, ".git"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(project, ".env"), CONTENT);
  writeFileSync(join(project, ".env.keys"), CONTENT);
  writeFileSync(join(project, "config.txt"), CONTENT);
  writeFileSync(join(outside, ".env"), CONTENT);
});

afterEach(() => {
  server.close();
  rmSync(base, { recursive: true, force: true });
});

async function start(): Promise<string> {
  await new Promise<void>((resolve) => {
    server = listenLocally(createApp(project), 0, resolve);
  });
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

async function statusOfEveryRoute(
  url: string,
  path: string,
): Promise<Record<string, number>> {
  const send = async (method: string, route: string, body: object) => {
    const res = await fetch(`${url}${route}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.status;
  };
  const read = await fetch(`${url}/api/file?path=${encodeURIComponent(path)}`);
  return {
    read: read.status,
    decrypt: await send("POST", "/api/decrypt", { path, key: "FOO" }),
    decryptAll: await send("POST", "/api/decrypt-all", { path }),
    update: await send("PUT", "/api/key", { path, key: "FOO", value: "x" }),
    add: await send("PUT", "/api/key", {
      path,
      key: "NEW",
      value: "x",
      isNew: true,
    }),
    remove: await send("DELETE", "/api/key", { path, key: "FOO" }),
  };
}

const REFUSED_EVERYWHERE = {
  read: 404,
  decrypt: 404,
  decryptAll: 404,
  update: 404,
  add: 404,
  remove: 404,
};

const ACCEPTED_EVERYWHERE = {
  read: 200,
  decrypt: 200,
  decryptAll: 200,
  update: 200,
  add: 200,
  remove: 200,
};

const refusedPaths: Record<string, () => { sent: string; target: string }> = {
  "an absolute path outside the project": () => ({
    sent: join(outside, ".env"),
    target: join(outside, ".env"),
  }),
  "a path climbing out of the project": () => ({
    sent: `${project}/../outside/.env`,
    target: join(outside, ".env"),
  }),
  "a path relative to the working directory": () => ({
    sent: relative(process.cwd(), join(outside, ".env")),
    target: join(outside, ".env"),
  }),
  "an encoded path": () => ({
    sent: `${project}/%2e%2e%2foutside%2f.env`,
    target: join(outside, ".env"),
  }),
  "the private keys file": () => ({
    sent: join(project, ".env.keys"),
    target: join(project, ".env.keys"),
  }),
  "a project file that is not an env file": () => ({
    sent: join(project, "config.txt"),
    target: join(project, "config.txt"),
  }),
};

for (const [name, build] of Object.entries(refusedPaths)) {
  test(`every route refuses ${name}`, async () => {
    const { sent, target } = build();
    const statuses = await statusOfEveryRoute(await start(), sent);
    assert.deepEqual(statuses, REFUSED_EVERYWHERE);
    assert.equal(readFileSync(target, "utf8"), CONTENT);
  });
}

const symlinkTargets: Record<string, () => string> = {
  "an env file outside the project": () => join(outside, ".env"),
  "the private keys file": () => join(project, ".env.keys"),
  "a file that is not an env file": () => join(project, "config.txt"),
};

for (const [name, target] of Object.entries(symlinkTargets)) {
  test(`every route refuses a symlink to ${name}`, async () => {
    const link = join(project, ".env.link");
    symlinkSync(target(), link);
    const url = await start();
    const files = (await (await fetch(`${url}/api/files`)).json()) as Array<{
      path: string;
    }>;
    assert.deepEqual(
      files.map((f) => f.path),
      [join(project, ".env")],
    );
    assert.deepEqual(await statusOfEveryRoute(url, link), REFUSED_EVERYWHERE);
    assert.equal(readFileSync(target(), "utf8"), CONTENT);
  });
}

test("every route refuses a file in a symlinked directory outside", async () => {
  symlinkSync(outside, join(project, "linked"));
  const sent = join(project, "linked", ".env");
  const statuses = await statusOfEveryRoute(await start(), sent);
  assert.deepEqual(statuses, REFUSED_EVERYWHERE);
  assert.equal(readFileSync(join(outside, ".env"), "utf8"), CONTENT);
});

test("every route refuses a listed file replaced by a symlink outside", async () => {
  const listed = join(project, ".env");
  const url = await start();
  rmSync(listed);
  symlinkSync(join(outside, ".env"), listed);
  const statuses = await statusOfEveryRoute(url, listed);
  assert.deepEqual(statuses, REFUSED_EVERYWHERE);
  assert.equal(readFileSync(join(outside, ".env"), "utf8"), CONTENT);
});

test("every route accepts a listed env file", async () => {
  const statuses = await statusOfEveryRoute(
    await start(),
    join(project, ".env"),
  );
  assert.deepEqual(statuses, ACCEPTED_EVERYWHERE);
});

test("a project opened through a symlink stays editable", async () => {
  const alias = join(base, "alias");
  symlinkSync(project, alias);
  project = alias;
  const statuses = await statusOfEveryRoute(await start(), join(alias, ".env"));
  assert.deepEqual(statuses, ACCEPTED_EVERYWHERE);
});
