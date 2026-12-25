import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { decryptAllValues, decryptFile, encryptFile } from "../core/dotenvx.js";
import {
  addKey,
  assignmentsIgnoredByDotenvx,
  readEnvFile,
  removeKey,
  updateKey,
} from "../core/parser/index.js";
import { saveKey } from "../core/saveKey.js";

const requireFromHere = createRequire(import.meta.url);
const dotenvx = requireFromHere("@dotenvx/dotenvx") as {
  parse: (src: string, options: object) => Record<string, string>;
};
const { scan } = createRequire(requireFromHere.resolve("@dotenvx/dotenvx"))(
  "@dotenvx/primitives",
) as { scan: (src: string) => { parsed: Record<string, string[]> } };

const VALUES: Record<string, string> = {
  empty: "",
  word: "word",
  spaces: "two words",
  "outer spaces": "  padded  ",
  "literal \\n": "a\\nb",
  "literal \\n and a space": "c:\\new folder\\table\\readme",
  "literal \\t": "a \\t b",
  "literal \\r": "a \\r b",
  "doubled backslash": "a\\\\nb \\\\ c",
  "trailing backslash": "c:\\dir\\",
  "escaped dollar": "\\$HOST x",
  "double quotes": 'say "hi"',
  "wrapped in double quotes": '"hi"',
  "single quotes": "it's",
  "wrapped in single quotes": "'hi there'",
  backticks: "a `b` c",
  "escaped double quote": 'a \\" b',
  "every quote": "a \"b\" 'c' `d`",
  "every quote and a hash": "a \"b\" 'c' `d` #e",
  hash: "a#b",
  "spaced hash": "a # b",
  "leading hash": "#fff",
  equals: "a=b==",
  "looks like a line": "OTHER=x",
  dollar: "pa$word",
  "braced variable": `http://\${HOST}/x y`,
  "real newline": "one\ntwo",
  "real and literal newlines": 'one\ntwo\\nthree "q"',
  "real newline and a comment": "one\n# two\nthree",
  "real tab": "a\tb",
  "carriage return": "a\r\nb",
  "one-line JSON key":
    '{"type": "service_account", "private_key": "-----BEGIN KEY-----\\nabc+/=\\n-----END KEY-----\\n", "id": 1}',
  "pretty JSON key": '{\n  "private_key": "BEGIN\\nabc\\n",\n  "n": 1\n}',
  "JSON with a dollar": '{"a": "x\\ny", "b": "$HOST"}',
  accents: "éàü ñ 漢字 🎉",
};

const QUOTES = ["", '"', "'", "`"];
const ENDINGS = ["", " ", " # note", "# note"];

let dir: string;
let file: string;

before(() => {
  dir = mkdtempSync(join(tmpdir(), "dotenvx-ui-parity-"));
  file = join(dir, ".env");
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

const content = () => readFileSync(file, "utf8");

function toolValues(): Record<string, string[]> {
  const values: Record<string, string[]> = {};
  for (const { key, value } of readEnvFile(file)) {
    values[key] = [...(values[key] ?? []), value];
  }
  return values;
}

function assertSameAsDotenvx() {
  assert.deepEqual(toolValues(), { ...scan(content()).parsed }, content());
}

function meaningAtRuntime(): Record<string, string> {
  const { DOTENV_PUBLIC_KEY: _, ...values } = dotenvx.parse(content(), {
    processEnv: { HOST: "example.org", word: "expanded" },
  });
  return values;
}

function* everyFile(): Generator<string> {
  for (const value of Object.values(VALUES)) {
    for (const quote of QUOTES) {
      for (const ending of ENDINGS) {
        yield `# top\nBEFORE='x'\nKEY=${quote}${value}${quote}${ending}\nAFTER="y"\n`;
      }
    }
  }
}

test("reads every value exactly as dotenvx does", () => {
  for (const src of everyFile()) {
    writeFileSync(file, src);
    assertSameAsDotenvx();
  }
});

for (const [name, src] of Object.entries({
  "yaml separator": "KEY: some value\nB=2\n",
  "spaces around equals": "  KEY = some value  \n\texport  B =2\n",
  "windows line endings": "A=1\r\nKEY=\"one\r\ntwo\" # c\r\nB='x'\r\n",
  "value on the next line": "KEY=\n'x'\nB=2\n",
  "unread lines": "MY KEY=x\nnothing\nB=2\nhttps://a.b/?c=d\n",
  "unclosed quote": "KEY=\"open\nB=2\nC='open\n",
  "duplicated key": "KEY=1\nB=2\nKEY=3\n",
  "no final newline": "A=1\nKEY=x",
  "only comments": "# KEY=1\n\n#B=2",
  "byte order mark": "\uFEFFKEY=1\nB=2\n",
})) {
  test(`reads like dotenvx: ${name}`, () => {
    writeFileSync(file, src);
    assertSameAsDotenvx();
  });
}

const REFUSED_WHEN_ADDED = ["every quote and a hash"];

for (const [name, value] of Object.entries(VALUES)) {
  test(`adds a value dotenvx reads back exactly: ${name}`, () => {
    const src = "BEFORE='x'\nAFTER=\"y\"\n";
    writeFileSync(file, src);
    if (REFUSED_WHEN_ADDED.includes(name)) {
      assert.throws(() => addKey(file, "KEY", value), /Cannot save KEY/);
      assert.equal(content(), src);
      return;
    }
    addKey(file, "KEY", value);
    assert.deepEqual(
      { ...scan(content()).parsed },
      { BEFORE: ["x"], AFTER: ["y"], KEY: [value] },
    );
    assertSameAsDotenvx();
  });
}

test("edits every value to every other or leaves the file unchanged", () => {
  for (const src of everyFile()) {
    for (const value of Object.values(VALUES)) {
      writeFileSync(file, src);
      const original = scan(src).parsed;
      try {
        updateKey(file, "KEY", value);
      } catch (err) {
        assert.match(String(err), /Cannot save KEY/);
        assert.equal(content(), src);
        continue;
      }
      assert.deepEqual(
        { ...scan(content()).parsed },
        { ...original, KEY: [value] },
        `${src} -> ${value} -> ${content()}`,
      );
    }
  }
});

test("removing a key never touches the others", () => {
  for (const src of everyFile()) {
    writeFileSync(file, src);
    const { KEY: _, ...others } = scan(src).parsed;
    removeKey(file, "KEY");
    assert.deepEqual({ ...scan(content()).parsed }, others);
  }
});

for (const [name, value] of Object.entries(VALUES)) {
  test(`encrypting then decrypting keeps the meaning: ${name}`, () => {
    for (const quote of QUOTES) {
      rmSync(join(dir, ".env.keys"), { force: true });
      const src = `BEFORE='x'\nKEY=${quote}${value}${quote} # note\nAFTER="y"\n`;
      writeFileSync(file, src);
      const literal = scan(src).parsed;
      const meaning = meaningAtRuntime();
      const ignored = assignmentsIgnoredByDotenvx(src);
      if (ignored.length > 0) {
        assert.throws(() => encryptFile(file), /Cannot encrypt line/);
        assert.equal(content(), src);
        continue;
      }
      encryptFile(file);
      assert.deepEqual(
        Object.entries(decryptAllValues(file)).filter(
          ([key]) => key !== "DOTENV_PUBLIC_KEY",
        ),
        Object.entries(literal).map(([key, values]) => [key, values.at(-1)]),
      );
      decryptFile(file);
      const { DOTENV_PUBLIC_KEY: _, ...decrypted } = scan(content()).parsed;
      assert.deepEqual(decrypted, { ...literal });
      assert.deepEqual(meaningAtRuntime(), meaning);
    }
  });
}

for (const [src, value, runtime] of [
  ["KEY='literal'\n", "pa$word it's", null],
  ["KEY='literal'\n", "pa$word", "pa$word"],
  [`KEY=http://\${HOST}/a\n`, `http://\${HOST}/b c`, "http://example.org/b c"],
  [`KEY="http://\${HOST}/a"\n`, `\${HOST} #x`, "example.org #x"],
] as const) {
  test(`editing keeps whether variables are expanded: ${src.trim()} -> ${value}`, () => {
    writeFileSync(file, src);
    updateKey(file, "KEY", value);
    assert.equal(scan(content()).parsed.KEY?.at(-1), value);
    if (runtime !== null) assert.equal(meaningAtRuntime().KEY, runtime);
  });
}

test("refuses a value no quoting can represent and explains it", () => {
  writeFileSync(file, "KEY=x\n");
  const impossible = "one\ntwo \\n \"a\" 'b' `c` #";
  for (const change of [
    () => updateKey(file, "KEY", impossible),
    () => addKey(file, "NEW", impossible),
    () => saveKey(file, "KEY", impossible, false),
  ]) {
    assert.throws(change, /no quoting style can represent this value exactly/);
    assert.equal(content(), "KEY=x\n");
  }
});

test("editing keeps the comment, spacing and separator of the line", () => {
  writeFileSync(file, "  export KEY = old  # why\r\nYAML: old\r\n");
  updateKey(file, "KEY", "new");
  updateKey(file, "YAML", "new");
  assert.equal(content(), "  export KEY = new  # why\r\nYAML: new\r\n");
});

test("editing a duplicated key changes the value dotenvx uses", () => {
  writeFileSync(file, "KEY=1\nKEY=2\n");
  updateKey(file, "KEY", "3");
  assert.deepEqual(scan(content()).parsed.KEY, ["3", "3"]);
});
