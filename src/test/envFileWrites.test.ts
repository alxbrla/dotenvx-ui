import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { addKey, removeKey, updateKey } from "../core/parser/index.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dotenvx-ui-writes-"));
  file = join(dir, ".env");
  writeFileSync(file, "FOO=bar\n");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const changes: Record<string, () => void> = {
  adding: () => addKey(file, "ADDED", "value"),
  updating: () => updateKey(file, "FOO", "updated"),
  removing: () => removeKey(file, "FOO"),
};

for (const [name, change] of Object.entries(changes)) {
  for (const mode of [0o600, 0o640, 0o666]) {
    test(`${name} a key keeps the ${mode.toString(8)} permissions`, () => {
      chmodSync(file, mode);
      change();
      assert.notEqual(readFileSync(file, "utf8"), "FOO=bar\n");
      assert.equal(statSync(file).mode & 0o777, mode);
    });
  }

  test(`${name} a key in a read-only file is refused`, () => {
    chmodSync(file, 0o400);
    assert.throws(change, /Failed to write/);
    assert.equal(readFileSync(file, "utf8"), "FOO=bar\n");
    assert.equal(statSync(file).mode & 0o777, 0o400);
    assert.deepEqual(readdirSync(dir), [".env"]);
  });
}
