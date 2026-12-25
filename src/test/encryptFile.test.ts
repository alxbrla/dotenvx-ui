import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { decryptAllValues, decryptFile, encryptFile } from "../core/dotenvx.js";
import { readEnvFile } from "../core/parser/index.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dotenvx-ui-encrypt-file-"));
  file = join(dir, ".env.production");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function assertRefusedAndUnchanged(expectedError: RegExp) {
  const before = readFileSync(file, "utf8");
  assert.throws(() => encryptFile(file), expectedError);
  assert.equal(readFileSync(file, "utf8"), before);
}

test("encryptFile reports an invalid public key", () => {
  writeFileSync(file, 'DOTENV_PUBLIC_KEY_PRODUCTION="broken"\nFOO=bar\n');
  assertRefusedAndUnchanged(/Could not encrypt FOO/);
});

test("encryptFile refuses a key name dotenvx cannot encrypt in place", () => {
  writeFileSync(file, "FOO=bar\nMY KEY=secret\n");
  assertRefusedAndUnchanged(/Cannot encrypt line 2: invalid key name/);
});

test("a decrypted environment file can be encrypted again", () => {
  writeFileSync(file, "FOO=bar\nBAZ=qux\n");
  encryptFile(file);
  decryptFile(file);
  encryptFile(file);
  const keys = readEnvFile(file);
  assert.deepEqual(
    keys.filter((k) => !k.encrypted).map((k) => k.key),
    ["DOTENV_PUBLIC_KEY_PRODUCTION"],
  );
  assert.equal(decryptAllValues(file).FOO, "bar");
  assert.equal(decryptAllValues(file).BAZ, "qux");
});

test("encryptFile accepts an empty value followed by a comment", () => {
  writeFileSync(file, "EMPTY= # to fill in\nFOO=bar\n");
  encryptFile(file);
  assert.equal(readEnvFile(file).find((k) => k.key === "EMPTY")?.value, "");
  assert.equal(decryptAllValues(file).FOO, "bar");
});

test("encryptFile encrypts a value in backticks", () => {
  writeFileSync(file, "FOO=bar\nTICKS=`secret value`\n");
  encryptFile(file);
  assert.equal(readFileSync(file, "utf8").includes("secret value"), false);
  assert.equal(decryptAllValues(file).TICKS, "secret value");
});
