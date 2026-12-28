import { StreamLanguage, type StringStream } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import type { CompletionSource } from "@codemirror/autocomplete";
import { inlineLiteralEnd, isLiteralEnv } from "./texScan";

// CodeMirror caches this small, flat state between lines. No extra scan of
// the manuscript on each keystroke and no changes to text or cursor offsets.
type TeXState = {
  mathEnd: string;
  literalEnd: string;
  pending: "" | "begin" | "end" | "link" | "string";
};
const mathEnv =
  /^(?:math|displaymath|equation|eqnarray|align|alignat|aligned|alignedat|flalign|gather|gathered|multline|split|cases|[pbBvV]?matrix|array)\*?$/;
const reference =
  /^(?:\w*cite\w*|label|(?:auto|page|name|eq|c|cp|v|cpage|hyper)?ref|bibitem|crefrange|pagerefrange|hyperlink|hypertarget)$/i;
const argument =
  /^(?:documentclass|usepackage|RequirePackage|bibliography|bibliographystyle|addbibresource|includegraphics|include|input|subfile|url|href|graphicspath|lstinputlisting)$/;
const structure =
  /^(?:part|chapter|(?:sub){0,2}section|(?:sub)?paragraph|title)$/;
const data = { commentTokens: { line: "%" } };

function texToken(s: StringStream, state: TeXState): string | null {
  if (state.literalEnd) {
    const at = s.string.indexOf(state.literalEnd, s.pos);
    if (at !== s.pos) {
      s.pos = at < 0 ? s.string.length : at;
      return state.literalEnd === "\\end{comment}" ? "comment" : null;
    }
    state.literalEnd = "";
  }
  if (s.eatSpace()) return null;
  if (s.peek() === "%") {
    s.skipToEnd();
    return "comment";
  }
  if (state.pending) {
    // Optional arguments may precede a key, as in \citep[see][p. 4]{key}.
    if (s.match(/^\[(?:[^\]\\%]|\\.)*\]/)) return "string";
    const role = state.pending;
    state.pending = "";
    if (s.match(/^\{[^{}\\%]*\}/)) {
      const name = s.current().slice(1, -1);
      if (role === "begin") {
        if (isLiteralEnv(name)) state.literalEnd = "\\end{" + name + "}";
        else if (!state.mathEnd && mathEnv.test(name)) state.mathEnd = name;
      } else if (role === "end" && state.mathEnd === name) state.mathEnd = "";
      return role === "link" ? "link" : "string";
    }
  }
  if (s.peek() === "\\") {
    const end = inlineLiteralEnd(s.string, s.pos);
    if (end > s.pos) {
      s.pos = end;
      return "monospace";
    }
    if (s.match(/^\\[a-zA-Z@]+\*?/)) {
      const name = s.current().slice(1).replace(/\*$/, "");
      if (name === "begin" || name === "end") state.pending = name;
      else if (reference.test(name)) state.pending = "link";
      else if (argument.test(name)) state.pending = "string";
      return structure.test(name) ? "heading" : "keyword";
    }
    // Consume control symbols in pairs. \% is a literal percent, while
    // \\% ends a row and starts a comment. Never consume the next line.
    s.next();
    const symbol = s.next();
    if (symbol === "(" || symbol === "[") {
      if (!state.mathEnd) state.mathEnd = symbol === "(" ? ")" : "]";
      return "operator";
    }
    if (symbol === ")" || symbol === "]") {
      if (state.mathEnd === symbol) state.mathEnd = "";
      return "operator";
    }
    return "keyword";
  }
  if (s.match(state.mathEnd === "$" ? /^\$/ : /^\${1,2}/)) {
    const mark = s.current();
    if (!state.mathEnd || state.mathEnd === mark)
      state.mathEnd = state.mathEnd ? "" : mark;
    return "operator";
  }
  if (s.match(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return "number";
  if (s.eat(/[{}[\]]/)) return "bracket";
  // Consume whole stretches of prose. A percent immediately following a
  // digit, including an ASCII-only comment, is still a comment.
  if (!s.eatWhile(/[^\\%$\d{}[\]\s]/)) s.next();
  return state.mathEnd ? "variableName.special" : null;
}

const tex = StreamLanguage.define<TeXState>({
  name: "stex",
  languageData: data,
  startState: () => ({ mathEnd: "", literalEnd: "", pending: "" }),
  token: texToken,
  blankLine(state) {
    state.pending = "";
    // Avoid coloring every later paragraph after an unfinished inline formula.
    if (state.mathEnd === "$" || state.mathEnd === ")") state.mathEnd = "";
  },
});

// A BibTeX key and a field name have different jobs. Keep ordinary field
// contents calm and avoid turning a percent-encoded URL into a comment.
const bib = StreamLanguage.define({
  name: "bibtex",
  languageData: data,
  startState: () => ({ key: false, closer: "", braces: 0, quoted: false }),
  token(s, state) {
    if (s.eatSpace()) return null;
    const field = !state.quoted && state.braces === 0;
    if (field && s.peek() === "%") {
      s.skipToEnd();
      return "comment";
    }
    if (field && s.match(/^@[A-Za-z]+(?=\s*(?:[{(]|$))/)) {
      state.closer = "";
      state.key = !/^@(comment|preamble|string)$/i.test(s.current());
      return "keyword";
    }
    if (s.match(/^\\(?:[A-Za-z@]+|.)/)) return "keyword";
    if (s.eat('"')) {
      if (state.braces === 0) state.quoted = !state.quoted;
      return "bracket";
    }
    // Parentheses in titles and URLs are data, even in @article(...).
    if (field && !state.closer && s.eat(/[({]/)) {
      state.closer = s.current() === "{" ? "}" : ")";
      return "bracket";
    }
    if (field && state.closer && s.eat(state.closer)) {
      state.closer = "";
      state.key = false;
      return "bracket";
    }
    if (s.eat("{")) {
      state.braces++;
      return "bracket";
    }
    if (s.eat("}")) {
      state.braces = Math.max(0, state.braces - 1);
      return "bracket";
    }
    if (state.key && s.match(/^[^,\s{}()]+/)) {
      state.key = false;
      return "link";
    }
    if (field && state.closer && s.match(/^[\w-]+(?=\s*=)/))
      return "attributeName";
    if (s.match(/^\d+/)) return "number";
    if (!s.eatWhile(/[^\s@\\%"(),{}\d=]/)) s.next();
    return null;
  },
});

export function sourceLanguage(path: string, complete?: CompletionSource) {
  if (/\.md$/i.test(path)) return markdown();
  if (/\.txt$/i.test(path)) return [];
  const language = /\.bib$/i.test(path) ? bib : tex;
  return complete
    ? [language, language.data.of({ autocomplete: complete })]
    : language;
}
