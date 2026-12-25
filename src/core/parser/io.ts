import { randomBytes } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { EnvKey } from "../types.js";
import {
  appendEntry,
  leadingComment,
  parseContent,
  removeEntries,
  replaceValuesOf,
} from "./content.js";
import { isEncryptedValue } from "./values.js";

export function readEnvFile(filePath: string): EnvKey[] {
  const content = readFileSync(filePath, "utf8");
  return parseContent(content).map((e) => ({
    key: e.key,
    value: e.value,
    encrypted: isEncryptedValue(e.value),
    comment: leadingComment(content, e),
  }));
}

export function addKey(filePath: string, key: string, value: string): void {
  assertValidKeyName(key);
  changeContent(filePath, (content) => {
    if (parseContent(content).some((e) => e.key === key)) {
      throw new Error(`Key "${key}" already exists in ${filePath}`);
    }
    return appendEntry(content, key, value);
  });
}

export function updateKey(filePath: string, key: string, value: string): void {
  changeContent(filePath, (content) => {
    if (!parseContent(content).some((e) => e.key === key)) {
      throw new Error(`Key "${key}" not found in ${filePath}`);
    }
    return replaceValuesOf(content, key, value);
  });
}

export function removeKey(filePath: string, key: string): void {
  changeContent(filePath, (content) => removeEntries(content, key));
}

export function changeContent(
  filePath: string,
  change: (content: string) => string,
): void {
  const content = readFileSync(filePath, "utf8");
  const changed = change(content);
  if (changed !== content) atomicWrite(filePath, changed);
}

export function assertValidKeyName(key: string): void {
  if (!/^[\w.-]+$/.test(key)) throw new Error(`Invalid key name "${key}"`);
}

function atomicWrite(filePath: string, content: string): void {
  const target = realpathSync(filePath);
  const tmp = join(
    dirname(target),
    `.dotenvx-ui-tmp-${randomBytes(6).toString("hex")}`,
  );
  try {
    accessSync(target, constants.W_OK);
    writeFileSync(tmp, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    chmodSync(tmp, statSync(target).mode & 0o777);
    renameSync(tmp, target);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw new Error(`Failed to write ${filePath}: ${(err as Error).message}`);
  }
}
