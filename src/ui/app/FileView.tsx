import { DiffView } from "./DiffView.js";
import { KeyTable } from "./KeyTable.js";
import type { EnvFile } from "./types.js";

export type View = "main" | "diff";

type Props = {
  file: EnvFile;
  files: EnvFile[];
  view: View;
  onRefresh: () => Promise<void>;
  onViewChange: (view: View) => void;
};

export function FileView({
  file,
  files,
  view,
  onRefresh,
  onViewChange,
}: Props) {
  if (view === "diff") {
    return (
      <DiffView
        key={file.path}
        file={file}
        files={files}
        onClose={() => onViewChange("main")}
      />
    );
  }
  return (
    <KeyTable
      key={file.path}
      file={file}
      files={files}
      onRefresh={onRefresh}
      onDiff={() => onViewChange("diff")}
    />
  );
}
