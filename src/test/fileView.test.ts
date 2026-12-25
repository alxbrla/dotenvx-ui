import assert from "node:assert/strict";
import { test } from "node:test";
import { FileView, type View } from "../ui/app/FileView.js";
import type { EnvFile } from "../ui/app/types.js";

function envFile(path: string): EnvFile {
  return {
    path,
    relativePath: path,
    package: ".",
    environment: "default",
    encrypted: true,
    hasPublicKey: true,
    keys: [{ key: "SECRET", value: "encrypted:abc", encrypted: true }],
  };
}

function identityOf(file: EnvFile, view: View) {
  const { type, key } = FileView({
    file,
    files: [file],
    view,
    onRefresh: async () => {},
    onViewChange: () => {},
  });
  return { type, key };
}

for (const view of ["main", "diff"] as const) {
  test(`${view} view: switching file discards the state of the previous one`, () => {
    assert.notDeepEqual(
      identityOf(envFile("/a/.env"), view),
      identityOf(envFile("/b/.env"), view),
    );
  });

  test(`${view} view: refreshing a file keeps its state`, () => {
    assert.deepEqual(
      identityOf(envFile("/a/.env"), view),
      identityOf(envFile("/a/.env"), view),
    );
  });
}
