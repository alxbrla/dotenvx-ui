import { encryptKeyOrThrow } from "./dotenvx.js";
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

  if (!mustEncrypt) {
    if (isNew) addKey(filePath, key, value);
    else updateKey(filePath, key, value);
    return;
  }
  if (isNew && matches.length > 0) {
    throw new Error(`Key "${key}" already exists in ${filePath}`);
  }
  encryptKeyOrThrow(filePath, key, value);
}

function belongsToEncryptedFile(keys: EnvKey[]): boolean {
  return keys.some((k) => k.encrypted || isPublicKeyName(k.key));
}

function isPublicKeyName(key: string): boolean {
  return key.startsWith("DOTENV_PUBLIC_KEY");
}
