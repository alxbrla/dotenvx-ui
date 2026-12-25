import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, test } from "node:test";
import { type Instance, render } from "ink";
import { createElement } from "react";
import { decryptAllValues, encryptFile } from "../core/dotenvx.js";
import { readEnvFile } from "../core/parser/index.js";
import { scan } from "../core/scanner.js";
import { App } from "../tui/App.js";

const ENTER = "\r";
const DOWN = "\u001B[B";
const CLEAR_LINE = ["\u0005", "\u0015"];

let dir: string;
let file: string;
let app: Instance | undefined;
let screen: string;
let stdin: PassThrough;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dotenvx-ui-tui-"));
  file = join(dir, ".env");
});

afterEach(() => {
  app?.unmount();
  app = undefined;
  rmSync(dir, { recursive: true, force: true });
});

function open() {
  screen = "";
  stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: () => {},
    ref: () => {},
    unref: () => {},
  });
  const stdout = Object.assign(new PassThrough(), { columns: 160, rows: 40 });
  stdout.on("data", (chunk) => {
    screen += chunk;
  });
  app = render(createElement(App, { files: scan(dir) }), {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
}

async function press(...keys: string[]) {
  for (const key of keys) {
    await new Promise((resolve) => setTimeout(resolve, 40));
    screen = "";
    stdin.write(key);
  }
  await new Promise((resolve) => setTimeout(resolve, 80));
}

function replaceInFile(pattern: RegExp, replacement: string) {
  writeFileSync(file, readFileSync(file, "utf8").replace(pattern, replacement));
}

function writeEncryptedFile() {
  writeFileSync(file, "SECRET=original\n");
  encryptFile(file);
}

const storedKey = (key: string) => readEnvFile(file).find((k) => k.key === key);

test("adding an encrypted key with an invalid public key is refused", async () => {
  writeEncryptedFile();
  rmSync(join(dir, ".env.keys"));
  replaceInFile(/^DOTENV_PUBLIC_KEY=.*$/m, 'DOTENV_PUBLIC_KEY="broken"');
  const before = readFileSync(file, "utf8");
  open();
  await press("\t", "a", "ADDED", ENTER, "leaked", ENTER, "y");
  assert.equal(readFileSync(file, "utf8"), before);
  assert.match(screen, /Error: Could not encrypt ADDED/);
  assert.doesNotMatch(screen, /Added ADDED/);
});

test("adding an encrypted key without a public key is refused", async () => {
  writeEncryptedFile();
  rmSync(join(dir, ".env.keys"));
  replaceInFile(/^DOTENV_PUBLIC_KEY=.*\n/m, "");
  const before = readFileSync(file, "utf8");
  open();
  await press("\t", "a", "ADDED", ENTER, "leaked", ENTER, "y");
  assert.equal(readFileSync(file, "utf8"), before);
  assert.equal(existsSync(join(dir, ".env.keys")), false);
  assert.match(screen, /Error: No public key found/);
});

test("editing an encrypted key with a mismatched public key is refused", async () => {
  writeEncryptedFile();
  replaceInFile(/^DOTENV_PUBLIC_KEY=.*$/m, 'DOTENV_PUBLIC_KEY="broken"');
  const before = readFileSync(file, "utf8");
  open();
  await press("\t", DOWN, ENTER, " edited", ENTER);
  assert.equal(readFileSync(file, "utf8"), before);
  assert.match(screen, /Error: Could not encrypt SECRET/);
  assert.doesNotMatch(screen, /Saved SECRET/);
});

test("adding an existing key shows an error", async () => {
  writeFileSync(file, "FOO=bar\n");
  open();
  await press("\t", "a", "FOO", ENTER, "other", ENTER);
  assert.equal(readFileSync(file, "utf8"), "FOO=bar\n");
  assert.match(screen, /Error: Key "FOO" already exists/);
});

test("adding to a file encrypted in the same session offers encryption", async () => {
  writeFileSync(file, "SECRET=original\n");
  open();
  await press("\t", "e", "y", "a", "ADDED", ENTER, "value", ENTER, "y");
  assert.equal(storedKey("ADDED")?.encrypted, true);
  assert.equal(decryptAllValues(file).ADDED, "value");
});

test("adding a plain key to an encrypted file stays possible", async () => {
  writeEncryptedFile();
  open();
  await press("\t", "a", "PORT", ENTER, "3000", ENTER, "n");
  assert.equal(storedKey("PORT")?.value, "3000");
});

test("editing and adding keep encrypted values readable", async () => {
  writeEncryptedFile();
  const value = "pa$word $(x) `y` \"q\" 'z' #h a=b";
  open();
  await press("\t", DOWN, ENTER, ...CLEAR_LINE, value, ENTER);
  await press("a", "ADDED", ENTER, value, ENTER, "y");
  for (const key of ["SECRET", "ADDED"]) {
    assert.equal(storedKey(key)?.encrypted, true);
    assert.equal(decryptAllValues(file)[key], value);
  }
});

for (const [name, lockOut] of Object.entries({
  "without a private key": () => rmSync(join(dir, ".env.keys")),
  "with a private key for only some values": () => {
    const foreign = readEnvFile(file).find((k) => k.key === "SECRET")!.value;
    rmSync(join(dir, ".env.keys"));
    writeEncryptedFile();
    writeFileSync(file, `${readFileSync(file, "utf8")}FOREIGN=${foreign}\n`);
  },
})) {
  test(`decrypting a file ${name} shows an error`, async () => {
    writeEncryptedFile();
    lockOut();
    const before = readFileSync(file, "utf8");
    open();
    await press("\t", "e", "y");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(readFileSync(file, "utf8"), before);
    assert.match(screen, /Error: No private key can decrypt/);
    assert.doesNotMatch(screen, /Decrypted/);
  });
}
