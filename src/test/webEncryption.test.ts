import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { decryptAllValues, encryptFile } from "../core/dotenvx.js";
import { readEnvFile } from "../core/parser/index.js";
import { createApp, listenLocally } from "../ui/server.js";

const SPECIAL_VALUES = {
  quotes: `it's "quoted" \`here\``,
  hash: "before #after # end",
  dollar: "cost $5 $ $$",
  newline: "line one\nline two",
  equals: "a=b==",
  backslash: "c:\\new\\table",
  empty: "",
};

let dir: string;
let file: string;
let server: Server | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dotenvx-ui-web-encryption-"));
  file = join(dir, ".env");
});

afterEach(() => {
  server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

function writeEncryptedFile(name = ".env") {
  file = join(dir, name);
  writeFileSync(file, "SECRET=original\n");
  encryptFile(file);
}

async function putKey(
  key: string,
  value: string,
  isNew: boolean,
): Promise<{ status: number; error?: string }> {
  await new Promise<void>((resolve) => {
    server = listenLocally(createApp(dir), 0, resolve);
  });
  const { port } = server!.address() as AddressInfo;
  const res = await fetch(`http://localhost:${port}/api/key`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: file, key, value, isNew }),
  });
  const { error } = (await res.json()) as { error?: string };
  return { status: res.status, error };
}

function storedKey(key: string) {
  return readEnvFile(file).find((k) => k.key === key);
}

async function assertRefusedAndUnchanged(
  key: string,
  isNew: boolean,
  expectedError: RegExp,
) {
  const before = readFileSync(file, "utf8");
  const { status, error } = await putKey(key, "leaked-value", isNew);
  assert.equal(status, 500);
  assert.match(error ?? "", expectedError);
  assert.equal(readFileSync(file, "utf8"), before);
}

for (const [name, value] of Object.entries(SPECIAL_VALUES)) {
  test(`editing an encrypted key keeps it encrypted: ${name}`, async () => {
    writeEncryptedFile();
    assert.equal((await putKey("SECRET", value, false)).status, 200);
    assert.equal(storedKey("SECRET")?.encrypted, true);
    assert.equal(decryptAllValues(file).SECRET, value);
  });

  test(`adding a key to an encrypted file encrypts it: ${name}`, async () => {
    writeEncryptedFile();
    assert.equal((await putKey("ADDED", value, true)).status, 200);
    assert.equal(storedKey("ADDED")?.encrypted, true);
    assert.equal(decryptAllValues(file).ADDED, value);
    assert.equal(decryptAllValues(file).SECRET, "original");
  });

  test(`a file that is not encrypted stays in plain text: ${name}`, async () => {
    writeFileSync(file, "FOO=bar\n");
    assert.equal((await putKey("FOO", value, false)).status, 200);
    assert.deepEqual(
      readEnvFile(file).map((k) => [k.key, k.value]),
      [["FOO", value]],
    );
    assert.equal(existsSync(join(dir, ".env.keys")), false);
  });
}

test("encrypts in files named after an environment", async () => {
  writeEncryptedFile(".env.production");
  assert.equal((await putKey("ADDED", "value", true)).status, 200);
  assert.equal(storedKey("ADDED")?.encrypted, true);
  assert.equal(decryptAllValues(file).ADDED, "value");
});

test("encrypts an added key when no other secret is left", async () => {
  writeEncryptedFile(".env.production");
  const publicKeyLine = readFileSync(file, "utf8")
    .split("\n")
    .find((line) => line.startsWith("DOTENV_PUBLIC_KEY"));
  writeFileSync(file, `${publicKeyLine}\n`);
  assert.equal((await putKey("ADDED", "value", true)).status, 200);
  assert.equal(storedKey("ADDED")?.encrypted, true);
});

test("encrypts with the public key alone", async () => {
  writeEncryptedFile();
  const keysFile = join(dir, ".env.keys");
  const privateKeys = readFileSync(keysFile, "utf8");
  rmSync(keysFile);
  assert.equal((await putKey("SECRET", "updated", false)).status, 200);
  assert.equal(storedKey("SECRET")?.encrypted, true);
  assert.equal(existsSync(keysFile), false);
  writeFileSync(keysFile, privateKeys);
  assert.equal(decryptAllValues(file).SECRET, "updated");
});

test("editing a plain key of an encrypted file keeps it plain", async () => {
  writeEncryptedFile();
  writeFileSync(file, `${readFileSync(file, "utf8")}PORT=3000\n`);
  assert.equal((await putKey("PORT", "4000", false)).status, 200);
  assert.equal(storedKey("PORT")?.value, "4000");
  assert.equal(storedKey("SECRET")?.encrypted, true);
});

test("never encrypts a public key", async () => {
  writeEncryptedFile();
  const publicKey = storedKey("DOTENV_PUBLIC_KEY")!.value;
  assert.equal(
    (await putKey("DOTENV_PUBLIC_KEY", publicKey, false)).status,
    200,
  );
  assert.equal(storedKey("DOTENV_PUBLIC_KEY")?.value, publicKey);
  server?.close();
  assert.equal(
    (await putKey("DOTENV_PUBLIC_KEY_CI", publicKey, true)).status,
    200,
  );
  assert.equal(storedKey("DOTENV_PUBLIC_KEY_CI")?.value, publicKey);
});

for (const [action, key, isNew] of [
  ["editing", "SECRET", false],
  ["adding", "ADDED", true],
] as const) {
  test(`${action} is refused when the public key is missing`, async () => {
    writeEncryptedFile();
    rmSync(join(dir, ".env.keys"));
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(/^DOTENV_PUBLIC_KEY=.*\n/m, ""),
    );
    await assertRefusedAndUnchanged(key, isNew, /public key/i);
    assert.equal(existsSync(join(dir, ".env.keys")), false);
  });

  test(`${action} is refused when the public key is invalid`, async () => {
    writeEncryptedFile();
    rmSync(join(dir, ".env.keys"));
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        /^DOTENV_PUBLIC_KEY=.*$/m,
        'DOTENV_PUBLIC_KEY="broken"',
      ),
    );
    await assertRefusedAndUnchanged(key, isNew, /public.?key/i);
  });
}

test("refuses a key name that would leave its value readable", async () => {
  writeEncryptedFile();
  await assertRefusedAndUnchanged("TOKEN=secret", true, /key name/i);
});

test("adding an existing key to an encrypted file is refused", async () => {
  writeEncryptedFile();
  await assertRefusedAndUnchanged("SECRET", true, /already exists/);
});

test("editing an unknown key of an encrypted file is refused", async () => {
  writeEncryptedFile();
  await assertRefusedAndUnchanged("MISSING", false, /not found/);
});
