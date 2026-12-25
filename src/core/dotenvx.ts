import { createRequire } from "node:module";

// @dotenvx/dotenvx ships runtime exports (keypair, logLevel options) that are
// missing from its type declarations — cast the whole import to avoid per-call
// type assertions throughout this file.
// biome-ignore lint/suspicious/noExplicitAny: dotenvx has no usable type declarations
const dotenvx: any = createRequire(import.meta.url)("@dotenvx/dotenvx");

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  assertValidKeyName,
  assignmentsIgnoredByDotenvx,
  changeContent,
  isEncryptedValue,
  parseContent,
  readEnvFile,
  replaceValue,
} from "./parser/index.js";
import type { EnvFile, EnvKey } from "./types.js";

export { isEncryptedValue };

export function getPrivateKey(envFile: EnvFile): string | null {
  const fromEnv = process.env.DOTENV_PRIVATE_KEY ?? null;
  if (fromEnv) return fromEnv;

  const keysFile = findKeysFile(envFile.path);
  if (!keysFile) return null;

  try {
    const keypairs = dotenvx.keypair(
      envFile.path,
      undefined,
      keysFile,
    ) as Record<string, string | null>;
    return keypairs.DOTENV_PRIVATE_KEY ?? null;
  } catch {
    return null;
  }
}

export function getPublicKey(envFile: EnvFile): string | null {
  try {
    const keypairs = dotenvx.keypair(envFile.path) as Record<
      string,
      string | null
    >;
    return keypairs.DOTENV_PUBLIC_KEY ?? null;
  } catch {
    return null;
  }
}

export function decryptValue(
  encryptedValue: string,
  envFilePath: string,
): string | null {
  if (!isEncryptedValue(encryptedValue)) return encryptedValue;
  return decryptLiterally([encryptedValue], envFilePath)[0] ?? null;
}

// Decrypts every encrypted value in the file in a single parse pass.
// Returns key → plaintext; keys that could not be decrypted (no private key)
// keep their encrypted value, so callers can detect them via isEncryptedValue.
// Use this instead of calling decryptValue in a loop — decryptValue re-parses
// the whole file per call, which is O(n²) on large files.
export function decryptAllValues(envFilePath: string): Record<string, string> {
  let keys: EnvKey[];
  try {
    keys = readEnvFile(envFilePath);
  } catch {
    return {};
  }
  const encrypted = keys.filter((k) => k.encrypted);
  const decrypted = decryptLiterally(
    encrypted.map((k) => k.value),
    envFilePath,
  );
  const plainByEncrypted = new Map(
    encrypted.map((k, i) => [k.value, decrypted[i] ?? k.value]),
  );
  return Object.fromEntries(
    keys.map((k) => [k.key, plainByEncrypted.get(k.value) ?? k.value]),
  );
}

export function isPublicKeyName(key: string): boolean {
  return key.startsWith("DOTENV_PUBLIC_KEY");
}

function isDotenvxInternalKey(key: string): boolean {
  return isPublicKeyName(key) || key.startsWith("DOTENV_PRIVATE_KEY");
}

// Encrypts every plain-text key in the file using dotenvx set().
// dotenvx generates a keypair automatically on first encrypt and writes
// the private key to .env.keys next to the file.
export function encryptFile(envFilePath: string): void {
  const [ignoredLine] = assignmentsIgnoredByDotenvx(
    readFileSync(envFilePath, "utf8"),
  );
  if (ignoredLine !== undefined) {
    throw new Error(`Cannot encrypt line ${ignoredLine}: invalid key name`);
  }
  encryptInPlace(
    envFilePath,
    readEnvFile(envFilePath).filter(
      (k) => !k.encrypted && !isDotenvxInternalKey(k.key),
    ),
  );
}

// Encrypts a single key value in the file.
export function encryptKey(
  envFilePath: string,
  keyName: string,
  plainValue: string,
): void {
  assertValidKeyName(keyName);
  if (!hasExistingKeypair(envFilePath)) {
    throw new Error(`No public key found to encrypt ${keyName}`);
  }
  encryptInPlace(envFilePath, [{ key: keyName, value: plainValue }]);
}

// Decrypts every encrypted key in the file back to plain text.
export function decryptFile(envFilePath: string): void {
  changeContent(envFilePath, (content) => {
    const entries = parseContent(content);
    const decrypted = decryptLiterally(
      entries.map((e) => e.value),
      envFilePath,
    );
    return entries.reduce((result, { key, value }, i) => {
      if (!isEncryptedValue(value)) return result;
      const plain = decrypted[i];
      if (typeof plain !== "string") {
        throw new Error(`No private key can decrypt ${key}`);
      }
      return replaceValue(result, i, plain, plain);
    }, content);
  });
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

type PlainKey = Pick<EnvKey, "key" | "value">;

function encryptInPlace(envFilePath: string, plainKeys: PlainKey[]): void {
  const original = readFileSync(envFilePath);
  const before = decryptAllValues(envFilePath);
  try {
    for (const { key, value } of plainKeys) {
      setEncrypted(envFilePath, key, value);
    }
    assertEncrypted(envFilePath, plainKeys, before);
  } catch (err) {
    if (!readFileSync(envFilePath).equals(original)) {
      writeFileSync(envFilePath, original);
    }
    throw err;
  }
}

function assertEncrypted(
  envFilePath: string,
  plainKeys: PlainKey[],
  before: Record<string, string>,
): void {
  const stillPlain = readEnvFile(envFilePath).find(
    (k) =>
      !k.encrypted &&
      k.value !== "" &&
      plainKeys.some(({ key }) => key === k.key),
  );
  if (stillPlain) throw new Error(`Could not encrypt ${stillPlain.key}`);

  const after = decryptAllValues(envFilePath);
  const newValues = Object.fromEntries(plainKeys.map((k) => [k.key, k.value]));
  for (const [key, value] of Object.entries({ ...before, ...newValues })) {
    const actual = after[key];
    const isEncryptedWithoutPrivateKey =
      key in newValues &&
      actual !== undefined &&
      isEncryptedValue(actual) &&
      actual !== before[key];
    if (actual !== value && !isEncryptedWithoutPrivateKey) {
      throw new Error(`Could not encrypt without changing ${key}`);
    }
  }
}

function setEncrypted(
  envFilePath: string,
  keyName: string,
  plainValue: string,
): void {
  const { processedEnvs } = dotenvx.set(keyName, plainValue, {
    path: envFilePath,
    encrypt: true,
    logLevel: "error",
  }) as { processedEnvs: Array<{ error?: Error }> };
  const error = processedEnvs.find((env) => env.error)?.error;
  if (error) {
    throw new Error(`Could not encrypt ${keyName}: ${error.message}`);
  }
}

function hasExistingKeypair(envFilePath: string): boolean {
  const noArmor = true;
  const keypair = dotenvx.keypair(
    envFilePath,
    undefined,
    undefined,
    noArmor,
  ) as Record<string, string | null>;
  return Object.values(keypair).some(Boolean);
}

// Suppress dotenvx's unconditional stderr/stdout diagnostic output (e.g.
// ☠ [MISSING_PRIVATE_KEY]) for the duration of fn, then restore streams.
function silenced<T>(fn: () => T): T {
  const origWrite = process.stderr.write.bind(process.stderr);
  const origOut = process.stdout.write.bind(process.stdout);
  // Only suppress dotenvx-style diagnostic lines
  const mute = (chunk: unknown) => {
    const s = String(chunk);
    if (
      s.includes("[MISSING_PRIVATE_KEY]") ||
      s.includes("could not decrypt") ||
      s.includes("☠")
    )
      return true;
    return false;
  };
  process.stderr.write = ((chunk: unknown, ...args: unknown[]) =>
    mute(chunk)
      ? true
      : (origWrite as (...a: unknown[]) => boolean)(
          chunk,
          ...args,
        )) as typeof process.stderr.write;
  process.stdout.write = ((chunk: unknown, ...args: unknown[]) =>
    mute(chunk)
      ? true
      : (origOut as (...a: unknown[]) => boolean)(
          chunk,
          ...args,
        )) as typeof process.stdout.write;
  try {
    return fn();
  } finally {
    process.stderr.write = origWrite;
    process.stdout.write = origOut;
  }
}

function findKeysFile(envFilePath: string): string | null {
  let dir = dirname(envFilePath);
  while (true) {
    const candidate = join(dir, ".env.keys");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function decryptLiterally(
  encryptedValues: string[],
  envFilePath: string,
): (string | null)[] {
  const privateKey = findPrivateKeys(envFilePath);
  if (!privateKey) return encryptedValues.map(() => null);

  const singleQuotedSoNothingIsExpanded = encryptedValues
    .map((value, i) =>
      /^encrypted:[A-Za-z0-9+/=]+$/.test(value) ? `VALUE_${i}='${value}'` : "",
    )
    .join("\n");
  const parsed = silenced(() =>
    dotenvx.parse(singleQuotedSoNothingIsExpanded, {
      privateKey,
      processEnv: {},
    }),
  ) as Record<string, string>;

  return encryptedValues.map((value, i) => {
    const plain = parsed[`VALUE_${i}`];
    return plain === undefined || plain === value ? null : plain;
  });
}

function findPrivateKeys(envFilePath: string): string {
  let fromKeypair: string[] = [];
  try {
    const keypair = dotenvx.keypair(
      envFilePath,
      undefined,
      findKeysFile(envFilePath) ?? undefined,
    ) as Record<string, string | null>;
    fromKeypair = Object.entries(keypair).flatMap(([name, value]) =>
      name.startsWith("DOTENV_PRIVATE_KEY") && value ? [value] : [],
    );
  } catch {}
  return [...fromKeypair, process.env.DOTENV_PRIVATE_KEY]
    .filter(Boolean)
    .join(",");
}
