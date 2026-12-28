export type Span = { from: number; to: number };
export type CiteSpan = Span & { key: string };
const han = /\p{Script=Han}/u;
const directive =
  /^%+\s*(?:!\s*(?:tex|bib|root)|[<>]|(?:tex|bib|latex)(?:-|\s*[:=])|region\b|endregion\b|arara:|coding[:=]|&)/i;
const literalName =
  /^(?:verbatim\*?|Verbatim\*?|BVerbatim|lstlisting\*?|minted\*?|comment|filecontents\*?|alltt)$/;
const literal = /\\begin\s*\{([^{}\s]+)\}/y;
export const isLiteralEnv = (name: string) => literalName.test(name);

// Share the exact literal boundaries with the incremental editor lexer.
export function inlineLiteralEnd(s: string, from: number) {
  if (s[from + 1] !== "v" && s[from + 1] !== "l") return from;
  const inline = /^\\(?:verb\*?|lstinline\*?(?:\[[^\]\n]*\])?)([^\w\s])/.exec(
    s.slice(from, from + 512),
  );
  if (!inline) return from;
  const newline = s.indexOf("\n", from);
  const close = s.indexOf(inline[1], from + inline[0].length);
  const end = newline < 0 ? s.length : newline;
  return close < 0 ? end : Math.min(end, close + 1);
}

// Mask syntax without changing UTF-16 offsets, so the build, outline and
// editor all see the same active TeX. This is a lexer, not a macro expander.
export function scanTeX(s: string, preserveBreaks = false) {
  const ignored: Span[] = [],
    comments: Span[] = [];
  const tokens = /[\\%]/g;
  for (let m; (m = tokens.exec(s));) {
    const from = m.index;
    if (m[0] === "%") {
      const newline = s.indexOf("\n", from);
      const to = newline === -1 ? s.length : newline;
      ignored.push({ from, to });
      const text = s.slice(from, to);
      if (han.test(text) && !directive.test(text)) {
        const start = s.lastIndexOf("\n", from - 1) + 1;
        const whole = /^[ \t]*$/.test(s.slice(start, from));
        // Include just one line ending for a full-line comment, including
        // at EOF. Adjacent replacements form one atomic cursor stop.
        let a = whole ? start : from,
          b = to;
        if (whole) {
          if (newline >= 0) b++;
          else if (a > 0) a -= s[a - 2] === "\r" ? 2 : 1;
        }
        const prev = comments.at(-1);
        if (prev && prev.to >= a) prev.to = Math.max(prev.to, b);
        else comments.push({ from: a, to: b });
      }
      tokens.lastIndex = to;
      continue;
    }
    const ch = s[from + 1];
    if (ch === "\\" || ch === "%") {
      if (!preserveBreaks && ch === "\\") ignored.push({ from, to: from + 2 });
      tokens.lastIndex = from + 2;
      continue;
    }
    if (ch === "b") {
      literal.lastIndex = from;
      const env = literal.exec(s);
      if (env && isLiteralEnv(env[1])) {
        const end = "\\end{" + env[1] + "}",
          endAt = s.indexOf(end, literal.lastIndex);
        const to = endAt < 0 ? s.length : endAt + end.length;
        ignored.push({ from, to });
        tokens.lastIndex = to;
        continue;
      }
    }
    if (ch === "v" || ch === "l") {
      const to = inlineLiteralEnd(s, from);
      if (to > from) {
        ignored.push({ from, to });
        tokens.lastIndex = to;
      }
    }
  }
  let at = 0;
  const pieces = [];
  for (const { from, to } of ignored) {
    pieces.push(s.slice(at, from), s.slice(from, to).replace(/[^\n]/g, " "));
    at = to;
  }
  pieces.push(s.slice(at));
  return { clean: pieces.join(""), comments };
}
export function citationSpans(clean: string) {
  const keys: CiteSpan[] = [];
  for (const match of clean.matchAll(
    /\\(?:auto|text|paren|smart|super|no|full|foot|footfull|vol)?cite(?:p|t|author|year|yearpar|alp|alt|num|title|date|url)?\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]+)\}/gi,
  )) {
    let i = match.index! + match[0].lastIndexOf("{") + 1;
    for (const item of match[1].split(",")) {
      const key = item.trim(),
        from = i + item.indexOf(key);
      if (key && !/[\s\\]/.test(key))
        keys.push({ from, to: from + key.length, key });
      i += item.length + 1;
    }
  }
  return keys;
}
