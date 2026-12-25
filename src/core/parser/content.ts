import { possibleRawValues, type Quote, readRawValue } from "./values.js";

type Entry = {
  key: string;
  value: string;
  quote: Quote;
  start: number;
  valueStart: number;
  valueEnd: number;
  blockStart: number;
  blockEnd: number;
};

const LINE_AS_READ_BY_DOTENVX =
  /^\s*((?:export\s+)?)([\w.-]+)(\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?$/dgm;

export function parseContent(content: string): Entry[] {
  const entries: Entry[] = [];
  for (const match of content.matchAll(LINE_AS_READ_BY_DOTENVX)) {
    const [, , key = "", , raw = ""] = match;
    const start = match.indices![1]![0];
    const separatorEnd = match.indices![3]![1];
    const trimmed = raw.trim();
    const valueStart =
      trimmed === ""
        ? separatorEnd
        : separatorEnd + raw.length - raw.trimStart().length;
    const valueEnd = valueStart + trimmed.length;
    entries.push({
      key,
      ...readRawValue(raw),
      start,
      valueStart,
      valueEnd,
      blockStart: leadingCommentsStart(
        content,
        start,
        entries.at(-1)?.blockEnd ?? 0,
      ),
      blockEnd: nextLineStart(content, valueEnd),
    });
  }
  return entries;
}

export function leadingComment(
  content: string,
  entry: Entry,
): string | undefined {
  const comments = content
    .slice(entry.blockStart, lineStart(content, entry.start))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.trimStart().slice(1).trim());
  return comments.length > 0 ? comments.join("\n") : undefined;
}

export function assignmentsIgnoredByDotenvx(content: string): number[] {
  const entries = parseContent(content);
  const ignored: number[] = [];
  let position = 0;
  for (const [i, line] of content.split("\n").entries()) {
    const isRead = entries.some(
      (e) => position < e.blockEnd && position + line.length >= e.blockStart,
    );
    if (!isRead && line.includes("=") && !line.trimStart().startsWith("#")) {
      ignored.push(i + 1);
    }
    position += line.length + 1;
  }
  return ignored;
}

export function appendEntry(
  content: string,
  key: string,
  value: string,
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const [before, after] =
    content === "" || content.endsWith("\n")
      ? [content, content === "" ? "" : eol]
      : [content + eol, ""];
  const entries = parseContent(content);
  const added: Written = { key, value, quote: "" };
  return firstFaithful(
    key,
    possibleRawValues(value, "").map((raw) => `${before}${key}=${raw}${after}`),
    [...entries, added],
    entries.length,
  );
}

export function replaceValue(
  content: string,
  index: number,
  value: string,
  previousValue: string,
): string {
  const entries = parseContent(content);
  const { key, quote, valueStart, valueEnd } = entries[index]!;
  const mustKeepExpansion = quote === "'" || previousValue.includes("$");
  return firstFaithful(
    key,
    possibleRawValues(value, quote).map(
      (raw) => content.slice(0, valueStart) + raw + content.slice(valueEnd),
    ),
    entries.map((e, i) => (i === index ? { key, value, quote } : e)),
    index,
    mustKeepExpansion,
  );
}

export function replaceValuesOf(
  content: string,
  key: string,
  value: string,
): string {
  return parseContent(content).reduce(
    (result, entry, i) =>
      entry.key === key && entry.value !== value
        ? replaceValue(result, i, value, entry.value)
        : result,
    content,
  );
}

export function removeEntries(content: string, key: string): string {
  const entries = parseContent(content);
  const result = entries
    .filter((e) => e.key === key)
    .reduceRight(
      (text, e) => text.slice(0, e.blockStart) + text.slice(e.blockEnd),
      content,
    );
  const others = entries.filter((e) => e.key !== key);
  if (!isReadAs(parseContent(result), others)) {
    throw new Error(`Cannot remove ${key} without changing another value`);
  }
  return result;
}

type Written = Pick<Entry, "key" | "value" | "quote">;

function firstFaithful(
  key: string,
  candidates: string[],
  expected: Written[],
  changedIndex: number,
  mustKeepExpansion = false,
): string {
  const { value, quote } = expected[changedIndex]!;
  const isFaithful = (candidate: string) =>
    isReadAs(parseContent(candidate), expected);
  const expandsAsBefore = (candidate: string) =>
    !value.includes("$") ||
    isLiteral(parseContent(candidate)[changedIndex]!.quote) ===
      isLiteral(quote);
  const chosen =
    candidates.find((c) => isFaithful(c) && expandsAsBefore(c)) ??
    (mustKeepExpansion ? undefined : candidates.find(isFaithful));
  if (chosen === undefined) {
    throw new Error(
      `Cannot save ${key}: no quoting style can represent this value exactly`,
    );
  }
  return chosen;
}

function isReadAs(actual: Written[], expected: Written[]): boolean {
  return (
    actual.length === expected.length &&
    actual.every(
      ({ key, value }, i) =>
        key === expected[i]!.key && value === expected[i]!.value,
    )
  );
}

function isLiteral(quote: Quote): boolean {
  return quote === "'";
}

function lineStart(content: string, position: number): number {
  return content.lastIndexOf("\n", position - 1) + 1;
}

function nextLineStart(content: string, position: number): number {
  const end = content.indexOf("\n", position);
  return end === -1 ? content.length : end + 1;
}

function leadingCommentsStart(
  content: string,
  position: number,
  limit: number,
): number {
  let start = lineStart(content, position);
  while (start > limit) {
    const previous = lineStart(content, start - 1);
    if (!content.slice(previous, start).trimStart().startsWith("#")) break;
    start = previous;
  }
  return start;
}
