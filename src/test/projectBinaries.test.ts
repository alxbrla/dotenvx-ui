import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  decryptAllValues,
  decryptValue,
  encryptFile,
} from "../core/dotenvx.js";
import { readEnvFile } from "../core/parser/index.js";
import { saveKey } from "../core/saveKey.js";

const workingDirectory = process.cwd();
const BINARIES = ["dotenvx", "dotenvx-armor", "dotenvx-vlt", "dotenvx-ops"];

let dir: string;
let file: string;
let calls: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "dotenvx-ui-binaries-")));
  file = join(dir, ".env");
  calls = join(dir, "calls");
  mkdirSync(calls);
  const bin = join(dir, "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  for (const name of BINARIES) {
    writeFileSync(join(bin, name), `#!/bin/sh\ntouch "${calls}/${name}"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  process.env.DOTENVX_CONFIG = join(dir, "config");
  writeFileSync(file, "SECRET=value\n");
  process.chdir(dir);
});

afterEach(() => {
  process.chdir(workingDirectory);
  delete process.env.DOTENVX_CONFIG;
  rmSync(dir, { recursive: true, force: true });
});

test("encrypting, editing and reading never run a binary of the project", () => {
  encryptFile(file);
  saveKey(file, "SECRET", "edited", false);
  saveKey(file, "ADDED", "value", true);
  assert.equal(decryptAllValues(file).SECRET, "edited");
  assert.deepEqual(readdirSync(calls), []);
});

test("reading without a private key never runs a binary of the project", () => {
  encryptFile(file);
  rmSync(join(dir, ".env.keys"));
  const secret = readEnvFile(file).find((k) => k.key === "SECRET")!.value;
  assert.equal(decryptValue(secret, file), null);
  saveKey(file, "SECRET", "edited", false);
  assert.deepEqual(readdirSync(calls), []);
});
