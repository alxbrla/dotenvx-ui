import { encryptKey, isPublicKeyName } from "./dotenvx.js";
import { addKey, readEnvFile, updateKey } from "./parser/index.js";
import type { EnvKey } from "./types.js";

export function saveKey(
  filePath: string,
  key: string,
  value: string,
  isNew: boolean,
): void {
  const keys = readEnvFile(filePath);
  const matches = keys.filter((k) => k.key === key);
  const mustEncrypt = isNew
    ? belongsToEncryptedFile(keys) && !isPublicKeyName(key)
    : matches.some((k) => k.encrypted);

  if (mustEncrypt && isNew) addEncryptedKey(filePath, key, value);
  else if (mustEncrypt) encryptKey(filePath, key, value);
  else if (isNew) addKey(filePath, key, value);
  else updateKey(filePath, key, value);
}

export function addEncryptedKey(
  filePath: string,
  key: string,
  value: string,
): void {
  if (readEnvFile(filePath).some((k) => k.key === key)) {
    throw new Error(`Key "${key}" already exists in ${filePath}`);
  }
  encryptKey(filePath, key, value);
}

export function belongsToEncryptedFile(keys: EnvKey[]): boolean {
  return keys.some((k) => k.encrypted || isPublicKeyName(k.key));
}
