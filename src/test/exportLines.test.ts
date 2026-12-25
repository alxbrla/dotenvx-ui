import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { decryptAllValues, decryptFile, encryptFile } from "../core/dotenvx.js";
import { readEnvFile, removeKey } from "../core/parser/index.js";
import { saveKey } from "../core/saveKey.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dotenvx-ui-export-"));
  file = join(dir, ".env");
  writeFileSync(file, "# note\nexport FOO=bar\nBAZ=qux\n");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const content = () => readFileSync(file, "utf8");

test("lists an exported key by its name", () => {
  assert.deepEqual(
    readEnvFile(file).map((k) => k.key),
    ["FOO", "BAZ"],
  );
});

test("editing an exported key keeps export", () => {
  saveKey(file, "FOO", "new value", false);
  assert.equal(content(), '# note\nexport FOO="new value"\nBAZ=qux\n');
});

test("adding a key that is already exported is refused", () => {
  assert.throws(() => saveKey(file, "FOO", "x", true), /already exists/);
});

test("removing an exported key removes its line", () => {
  removeKey(file, "FOO");
  assert.equal(content(), "BAZ=qux\n");
});

test("encrypting, editing and decrypting an exported key keeps export", () => {
  encryptFile(file);
  assert.match(content(), /^export FOO="?encrypted:/m);
  saveKey(file, "FOO", "pa$word", false);
  assert.match(content(), /^export FOO="?encrypted:/m);
  assert.equal(content().match(/FOO=/g)?.length, 1);
  assert.equal(decryptAllValues(file).FOO, "pa$word");
  decryptFile(file);
  assert.match(content(), /^export FOO=pa\$word$/m);
});
