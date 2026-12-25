import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  decryptAllValues,
  decryptFile,
  decryptValue,
  encryptFile,
} from "../core/dotenvx.js";
import { addKey, readEnvFile } from "../core/parser/index.js";
import { saveKey } from "../core/saveKey.js";
import { createApp, listenLocally } from "../ui/server.js";

let dir: string;
let file: string;
let marker: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dotenvx-ui-literal-"));
  file = join(dir, ".env");
  marker = join(dir, "marker");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const LITERAL_VALUES: Record<string, () => string> = {
  "a variable name": () => "pa$word",
  "a doubled dollar": () => "pa$$w0rd",
  "a braced variable": () => `\${HOME}/x \${MISSING:-default}`,
  "an escaped dollar": () => "\\$x",
  "a command": () => `before $(touch ${marker}) after`,
  "a command in backticks": () => `before \`touch ${marker}\` after`,
  quotes: () => `it's "quoted"`,
  "a hash": () => "before #after # end",
  equals: () => "a=b==",
  newlines: () => "line one\nline $two\n$(three)",
  "an encrypted prefix": () => "encrypted:not-really",
};

function encryptedValueOf(key: string): string {
  const stored = readEnvFile(file).find((k) => k.key === key);
  assert.equal(stored?.encrypted, true);
  return stored!.value;
}

for (const [name, build] of Object.entries(LITERAL_VALUES)) {
  test(`an encrypted value is read back literally: ${name}`, () => {
    const value = build();
    writeFileSync(file, "SECRET=original\nword=expanded\n");
    encryptFile(file);
    saveKey(file, "SECRET", value, false);
    saveKey(file, "ADDED", value, true);
    for (const key of ["SECRET", "ADDED"]) {
      assert.equal(decryptValue(encryptedValueOf(key), file), value);
      assert.equal(decryptAllValues(file)[key], value);
    }
    assert.equal(existsSync(marker), false);
  });
}

for (const [name, build] of Object.entries(LITERAL_VALUES).filter(
  ([key]) => key !== "an encrypted prefix",
)) {
  test(`a plain value is listed literally: ${name}`, () => {
    const value = build();
    writeFileSync(file, "FOO=bar\n");
    addKey(file, "ADDED", value);
    assert.equal(decryptAllValues(file).ADDED, value);
    assert.equal(existsSync(marker), false);
  });

  test(`encrypting then decrypting a file keeps the value: ${name}`, () => {
    const value = build();
    writeFileSync(file, "FOO=bar\n");
    addKey(file, "ADDED", value);
    encryptFile(file);
    encryptedValueOf("ADDED");
    decryptFile(file);
    assert.equal(
      readEnvFile(file).find((k) => k.key === "ADDED")?.value,
      value,
    );
    assert.equal(existsSync(marker), false);
  });
}

for (const quote of ["", '"', "'"]) {
  test(`no web route runs a command from a file quoted with [${quote}]`, async () => {
    const command = `$(touch ${marker})`;
    writeFileSync(file, "SECRET=original\n");
    encryptFile(file);
    saveKey(file, "SECRET", command, false);
    writeFileSync(
      file,
      `${readFileSync(file, "utf8")}PLAIN=${quote}${command}${quote}\nTICKS=${quote}\`touch ${marker}\`${quote}\n`,
    );
    const server = await new Promise<ReturnType<typeof listenLocally>>(
      (resolve) => {
        const s = listenLocally(createApp(dir), 0, () => resolve(s));
      },
    );
    const url = `http://localhost:${(server.address() as AddressInfo).port}`;
    const send = async (method: string, route: string, body: object) => {
      const res = await fetch(`${url}${route}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, ...body }),
      });
      assert.equal(res.status, 200);
      return (await res.json()) as {
        value?: string;
        values?: Record<string, string>;
      };
    };
    try {
      await fetch(`${url}/api/files`);
      for (const key of ["SECRET", "PLAIN"]) {
        const { value } = await send("POST", "/api/decrypt", { key });
        assert.equal(value, command);
      }
      const { values } = await send("POST", "/api/decrypt-all", {});
      assert.equal(values?.SECRET, command);
      assert.equal(values?.PLAIN, command);
      await send("PUT", "/api/key", { key: "PLAIN", value: command });
      await send("PUT", "/api/key", {
        key: "NEW",
        value: command,
        isNew: true,
      });
      await send("DELETE", "/api/key", { key: "TICKS" });
      assert.equal(existsSync(marker), false);
    } finally {
      server.close();
    }
  });
}

test("decrypts a file named after an environment", () => {
  file = join(dir, ".env.production");
  writeFileSync(file, "SECRET=pa$word\n");
  encryptFile(file);
  assert.equal(decryptValue(encryptedValueOf("SECRET"), file), "pa$word");
  assert.equal(decryptAllValues(file).SECRET, "pa$word");
});

test("a value encrypted for another key is reported as unreadable", () => {
  writeFileSync(file, "SECRET=value\n");
  encryptFile(file);
  const encrypted = encryptedValueOf("SECRET");
  rmSync(join(dir, ".env.keys"));
  const other = join(dir, ".env.other");
  writeFileSync(other, `OWN=mine\n`);
  encryptFile(other);
  writeFileSync(other, `${readFileSync(other, "utf8")}SECRET=${encrypted}\n`);
  assert.equal(decryptValue(encrypted, other), null);
  assert.equal(decryptAllValues(other).SECRET, encrypted);
  assert.equal(decryptAllValues(other).OWN, "mine");
});
