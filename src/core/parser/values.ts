export type Quote = "" | '"' | "'" | "`";

export function isEncryptedValue(value: string): boolean {
  return value.startsWith("encrypted:");
}

export function readRawValue(raw: string): { value: string; quote: Quote } {
  const trimmed = raw.replace(/\r\n?/g, "\n").trim();
  const quote = isQuote(trimmed[0]) ? trimmed[0] : "";
  const unquoted = trimmed.replace(/^(['"`])([\s\S]*)\1$/gm, "$2");
  const value =
    quote === '"'
      ? unquoted
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
      : unquoted;
  return { value, quote };
}

export function possibleRawValues(value: string, preferred: Quote): string[] {
  const escaped = value.replace(/\n/g, "\\n").replace(/\r/g, "\\r");
  const forms: { quote: Quote; text: string }[] = [
    { quote: "", text: value },
    { quote: '"', text: escaped },
    { quote: "'", text: value },
    { quote: "`", text: value },
    { quote: '"', text: value },
  ];
  const rank = ({ quote, text }: { quote: Quote; text: string }) => {
    const isPlainlyReadable =
      quote === ""
        ? /^[^\s#"'`]+$/.test(text)
        : !text.includes(quote) && !text.endsWith("\\");
    return (isPlainlyReadable ? 0 : 2) + (quote === preferred ? 0 : 1);
  };
  return forms
    .toSorted((a, b) => rank(a) - rank(b))
    .map(({ quote, text }) => quote + text + quote);
}

function isQuote(char: string | undefined): char is Exclude<Quote, ""> {
  return char === '"' || char === "'" || char === "`";
}
