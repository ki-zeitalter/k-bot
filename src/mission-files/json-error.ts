const JSON_NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const HEX_QUAD = /[0-9a-fA-F]{4}/y;

function lineAtOffset(source: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, source.length);
  for (let i = 0; i < limit; i++) {
    if (source.charCodeAt(i) === 0x0a) line += 1;
  }
  return line;
}

/**
 * Finds the 1-based line number of the first JSON syntax error in `source`.
 * Used when the JS engine's `JSON.parse` error omits a line or position (e.g. V8's `Unexpected token`).
 */
function findJsonErrorLine(source: string): number {
  let pos = 0;
  const len = source.length;

  const skipWhitespace = () => {
    while (pos < len) {
      const ch = source.charCodeAt(pos);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) pos++;
      else break;
    }
  };

  function fail(): never {
    throw pos;
  }

  const parseEscape = () => {
    pos++;
    const esc = source[pos];
    if (esc === undefined) fail();
    if (esc === "u") {
      pos++;
      HEX_QUAD.lastIndex = pos;
      if (!HEX_QUAD.test(source)) fail();
      pos += 4;
      return;
    }
    if (!'"\\/bfnrt'.includes(esc)) fail();
    pos++;
  };

  const parseString = () => {
    if (source[pos] !== '"') fail();
    pos++;
    while (pos < len) {
      const ch = source.charCodeAt(pos);
      if (ch === 0x22) {
        pos++;
        return;
      }
      if (ch < 0x20) fail();
      if (ch === 0x5c) parseEscape();
      else pos++;
    }
    fail();
  };

  const parseNumber = () => {
    JSON_NUMBER.lastIndex = pos;
    const match = JSON_NUMBER.exec(source);
    if (!match) fail();
    pos += match[0].length;
  };

  const parseLiteral = (literal: string) => {
    if (!source.startsWith(literal, pos)) fail();
    pos += literal.length;
  };

  const parseArray = () => {
    pos++; // '['
    skipWhitespace();
    if (source[pos] === "]") {
      pos++;
      return;
    }
    while (true) {
      parseValue();
      skipWhitespace();
      if (source[pos] === ",") {
        pos++;
        skipWhitespace();
      } else if (source[pos] === "]") {
        pos++;
        return;
      } else {
        fail();
      }
    }
  };

  const parseObject = () => {
    pos++; // '{'
    skipWhitespace();
    if (source[pos] === "}") {
      pos++;
      return;
    }
    while (true) {
      parseString();
      skipWhitespace();
      if (source[pos] !== ":") fail();
      pos++;
      skipWhitespace();
      parseValue();
      skipWhitespace();
      if (source[pos] === ",") {
        pos++;
        skipWhitespace();
      } else if (source[pos] === "}") {
        pos++;
        return;
      } else {
        fail();
      }
    }
  };

  const parseValue = () => {
    skipWhitespace();
    if (pos >= len) fail();
    const ch = source[pos];
    if (ch === "{") parseObject();
    else if (ch === "[") parseArray();
    else if (ch === '"') parseString();
    else if (ch === "t") parseLiteral("true");
    else if (ch === "f") parseLiteral("false");
    else if (ch === "n") parseLiteral("null");
    else if (ch === "-" || (ch !== undefined && ch >= "0" && ch <= "9")) {
      parseNumber();
    } else {
      fail();
    }
  };

  try {
    parseValue();
    skipWhitespace();
    if (pos < len) fail();
  } catch (errorOffset) {
    if (typeof errorOffset === "number") {
      return lineAtOffset(source, errorOffset);
    }
  }
  return lineAtOffset(source, source.length);
}

/**
 * Formats a `JSON.parse` failure so it always names the 1-based line in the file.
 * Derives the line by scanning `source` directly so file content embedded in engine
 * error messages cannot mislead line reporting.
 */
export function formatJsonSyntaxError(source: string, error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  const line = findJsonErrorLine(source);
  return `line ${line}: Invalid JSON (${detail})`;
}
