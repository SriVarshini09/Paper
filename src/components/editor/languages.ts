import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StreamParser } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import type { Extension } from "@codemirror/state";
import { tags as t } from "@lezer/highlight";

export type EditorLanguage = "latex" | "typst" | "bibtex" | "markdown" | "plain";

export function languageForPath(path: string): EditorLanguage {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (["tex", "sty", "cls", "ltx", "bbl"].includes(ext)) return "latex";
  if (ext === "typ") return "typst";
  if (ext === "bib") return "bibtex";
  if (ext === "md" || ext === "markdown") return "markdown";
  return "plain";
}

// ───────────────────────────── Typst ─────────────────────────────

interface TypstState {
  inBlockComment: number;
  inMath: boolean;
  inRaw: number;
  inString: boolean;
  codeDepth: number;
}

const TYPST_KEYWORDS = new Set(["let", "set", "show", "import", "include", "if", "else", "for", "in", "while", "return", "break", "continue", "context", "and", "or", "not", "none", "auto", "true", "false"]);

const typstParser: StreamParser<TypstState> = {
  name: "typst",
  startState: () => ({ inBlockComment: 0, inMath: false, inRaw: 0, inString: false, codeDepth: 0 }),
  token(stream, state) {
    if (state.inBlockComment > 0) {
      while (!stream.eol()) {
        if (stream.match("/*")) state.inBlockComment++;
        else if (stream.match("*/")) {
          state.inBlockComment--;
          if (state.inBlockComment === 0) break;
        } else stream.next();
      }
      return "comment";
    }
    if (state.inRaw > 0) {
      const fence = "`".repeat(state.inRaw);
      if (stream.skipTo(fence)) {
        stream.match(fence);
        state.inRaw = 0;
      } else stream.skipToEnd();
      return "string";
    }
    if (state.inString) {
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === "\\") stream.next();
        else if (ch === '"') {
          state.inString = false;
          break;
        }
      }
      return "string";
    }
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match("/*")) {
      state.inBlockComment = 1;
      return "comment";
    }
    if (state.inMath) {
      if (stream.eat("$")) {
        state.inMath = false;
        return "keyword";
      }
      if (stream.match(/^[A-Za-z]+/)) return "variableName";
      stream.next();
      return "string-2";
    }
    if (stream.sol() && state.codeDepth === 0 && stream.match(/^\s*=+\s/)) {
      stream.skipToEnd();
      return "header";
    }
    if (stream.match(/^```+/)) {
      state.inRaw = stream.current().length;
      return "string";
    }
    if (stream.match(/^`[^`]*`/)) return "string";
    if (stream.peek() === '"' && state.codeDepth > 0) {
      stream.next();
      state.inString = true;
      return "string";
    }
    if (stream.eat("$")) {
      state.inMath = true;
      return "keyword";
    }
    if (stream.match(/^#[A-Za-z_][\w-]*/)) {
      const word = stream.current().slice(1);
      if (stream.peek() === "(") state.codeDepth = Math.max(state.codeDepth, 0);
      return TYPST_KEYWORDS.has(word) ? "keyword" : "def";
    }
    if (state.codeDepth > 0 || stream.string.trimStart().startsWith("#")) {
      if (stream.match(/^\d+(\.\d+)?(pt|mm|cm|in|em|fr|%|deg)?/)) return "number";
      if (stream.match(/^[A-Za-z_][\w-]*(?=\s*:)/)) return "propertyName";
    }
    if (stream.eat("(")) {
      state.codeDepth++;
      return "bracket";
    }
    if (stream.eat(")")) {
      state.codeDepth = Math.max(0, state.codeDepth - 1);
      return "bracket";
    }
    if (stream.match(/^<[A-Za-z0-9_:.\-]+>/)) return "meta";
    if (stream.match(/^@[A-Za-z0-9_:.\-]*[A-Za-z0-9_]/)) return "link";
    if (stream.match(/^\*[^*\n]+\*/)) return "strong";
    if (stream.match(/^_[^_\n]+_/)) return "emphasis";
    if (stream.sol() && stream.match(/^\s*[-+]\s/)) return "list";
    if (stream.match(/^\\./)) return "escape";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "//", block: { open: "/*", close: "*/" } } },
};

// ───────────────────────────── BibTeX ─────────────────────────────

const bibParser: StreamParser<{ inEntry: boolean }> = {
  name: "bibtex",
  startState: () => ({ inEntry: false }),
  token(stream, state) {
    if (stream.match(/^%.*/)) return "comment";
    if (stream.match(/^@[A-Za-z]+/)) {
      state.inEntry = true;
      return "keyword";
    }
    if (stream.match(/^[A-Za-z][\w-]*(?=\s*=)/)) return "propertyName";
    if (stream.match(/^\{[^{}\s,]+,/)) return "def";
    if (stream.match(/^"[^"]*"/)) return "string";
    if (stream.match(/^\d+/)) return "number";
    if (stream.match(/^[{}]/)) return "bracket";
    stream.next();
    return null;
  },
};

const highlight = HighlightStyle.define([
  { tag: t.keyword, class: "tok-keyword" },
  { tag: [t.function(t.variableName), t.definition(t.variableName), t.tagName], class: "tok-def" },
  { tag: [t.atom, t.bool, t.special(t.variableName)], class: "tok-atom" },
  { tag: t.number, class: "tok-number" },
  { tag: [t.string, t.special(t.string)], class: "tok-string" },
  { tag: t.comment, class: "tok-comment" },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3], class: "tok-heading" },
  { tag: t.strong, class: "tok-strong" },
  { tag: t.emphasis, class: "tok-em" },
  { tag: [t.link, t.url], class: "tok-link" },
  { tag: [t.meta, t.labelName], class: "tok-meta" },
  { tag: [t.propertyName, t.attributeName], class: "tok-prop" },
  { tag: [t.bracket, t.brace, t.squareBracket, t.paren], class: "tok-bracket" },
  { tag: t.variableName, class: "tok-var" },
  { tag: [t.escape, t.processingInstruction], class: "tok-escape" },
  { tag: t.list, class: "tok-list" },
  { tag: t.invalid, class: "tok-invalid" },
]);

export function languageExtension(lang: EditorLanguage): Extension[] {
  const base = [syntaxHighlighting(highlight)];
  switch (lang) {
    case "latex":
      return [StreamLanguage.define(stex), ...base];
    case "typst":
      return [StreamLanguage.define(typstParser), ...base];
    case "bibtex":
      return [StreamLanguage.define(bibParser), ...base];
    case "markdown":
      return [markdown(), ...base];
    default:
      return base;
  }
}
