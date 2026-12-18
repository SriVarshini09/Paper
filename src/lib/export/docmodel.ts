/**
 * Engine-neutral manuscript model used by the DOCX exporter.
 * LaTeX and Typst sources are lowered into blocks of styled runs; citations and cross-references
 * stay symbolic until rendering so numbering is resolved consistently.
 */
import { bibEntryAuthors, cleanBibValue, parseBibtex, type BibEntry } from "@/lib/citations/bibtex";
import { flattenLatex, splitDocument, stripComments } from "@/lib/tex/latex";
import { findTypstCalls, namedArg, readTypstGroup, stripTypstComments, unquote } from "@/lib/typst/parse";
import { extractLatexTemplateData } from "@/lib/venues/autoformat";
import type { Author } from "@/lib/venues/types";

export type Run =
  | { kind: "text"; text: string; bold?: boolean; italic?: boolean; mono?: boolean; sup?: boolean }
  | { kind: "cite"; keys: string[]; textual?: boolean }
  | { kind: "ref"; key: string };

export type Block =
  | { type: "heading"; level: number; runs: Run[]; numbered: boolean; label?: string }
  | { type: "para"; runs: Run[] }
  | { type: "list"; ordered: boolean; items: Run[][] }
  | { type: "equation"; text: string; numbered: boolean; label?: string }
  | { type: "figure"; caption: Run[]; image?: string; label?: string; placeholder?: string }
  | { type: "table"; caption: Run[]; rows: Run[][][]; label?: string }
  | { type: "code"; text: string };

export interface ManuscriptDoc {
  title: string;
  authors: Author[];
  abstract: Run[];
  keywords: string[];
  blocks: Block[];
  appendix: Block[];
  acknowledgments?: Run[];
  bib: Map<string, BibEntry>;
}

// ───────────────────────────── shared helpers ─────────────────────────────

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ",
  lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  times: "×", cdot: "·", pm: "±", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", sim: "∼", infty: "∞", sum: "∑", prod: "∏",
  int: "∫", partial: "∂", nabla: "∇", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩", forall: "∀", exists: "∃",
  rightarrow: "→", to: "→", leftarrow: "←", Rightarrow: "⇒", Leftrightarrow: "⇔", mapsto: "↦", ldots: "…", cdots: "⋯", dots: "…", circ: "∘",
  log: "log", exp: "exp", max: "max", min: "min", arg: "arg", sin: "sin", cos: "cos", lim: "lim", mathbb: "", mathcal: "", mathbf: "", mathrm: "",
  propto: "∝", ell: "ℓ", top: "⊤", star: "⋆", langle: "⟨", rangle: "⟩", mid: "|", quad: " ", qquad: "  ",
};

/** Readable plain-text rendering of LaTeX math (Word users can retype complex equations). */
export function mathToText(src: string): string {
  return src
    .replace(/\\(?:label|tag)\{[^}]*\}/g, "")
    .replace(/\\(?:text|mathrm|operatorname|textrm|mathit|mathbf|boldsymbol|mathbb|mathcal|mathsf)\{([^}]*)\}/g, "$1")
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)")
    .replace(/\\sqrt\{([^{}]*)\}/g, "√($1)")
    .replace(/\\([A-Za-z]+)/g, (_m, name: string) => GREEK[name] ?? name)
    .replace(/\\[,;:! ]/g, " ")
    .replace(/\\\\/g, "; ")
    .replace(/&/g, "")
    .replace(/\^\{([^}]*)\}/g, "^($1)")
    .replace(/_\{([^}]*)\}/g, "_($1)")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function text(t: string, style: Partial<Extract<Run, { kind: "text" }>> = {}): Run {
  return { kind: "text", text: t, ...style };
}

export function runsToPlain(runs: Run[]): string {
  return runs.map((r) => (r.kind === "text" ? r.text : r.kind === "cite" ? `[${r.keys.join(", ")}]` : `?`)).join("");
}

// ───────────────────────────── LaTeX ─────────────────────────────

function readBraced(s: string, i: number): { content: string; end: number } | null {
  if (s[i] !== "{") return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "\\") {
      j++;
      continue;
    }
    if (s[j] === "{") depth++;
    else if (s[j] === "}") {
      depth--;
      if (depth === 0) return { content: s.slice(i + 1, j), end: j + 1 };
    }
  }
  return null;
}

function skipOpt(s: string, i: number): number {
  while (s[i] === "[") {
    const close = s.indexOf("]", i);
    if (close < 0) return i;
    i = close + 1;
  }
  return i;
}

const TEXT_ESCAPES: Record<string, string> = { "%": "%", "&": "&", _: "_", "#": "#", $: "$", "{": "{", "}": "}", " ": " ", ",": " ", ";": " ", "!": "", "\\": " " };
const DROP_WITH_ARG = new Set(["label", "vspace", "hspace", "index", "nocite", "phantomsection", "addcontentsline", "pagestyle", "thispagestyle", "setlength", "linewidth", "includegraphics", "bibliographystyle", "bibliography"]);
const SIMPLE_WORDS: Record<string, string> = { LaTeX: "LaTeX", TeX: "TeX", ldots: "…", dots: "…", textendash: "–", textemdash: "—", today: new Date().toISOString().slice(0, 10), ie: "i.e.", eg: "e.g.", etal: "et al.", textasciitilde: "~", textbackslash: "\\", "&": "&" };

/** Converts inline LaTeX to styled runs. */
export function latexInline(src: string, style: { bold?: boolean; italic?: boolean } = {}): Run[] {
  const out: Run[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push(text(buf, { ...style }));
    buf = "";
  };
  const s = src;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "%") {
      while (i < s.length && s[i] !== "\n") i++;
      continue;
    }
    if (ch === "$") {
      const dbl = s[i + 1] === "$";
      const close = s.indexOf(dbl ? "$$" : "$", i + (dbl ? 2 : 1));
      if (close > i) {
        flush();
        out.push(text(mathToText(s.slice(i + (dbl ? 2 : 1), close)), { ...style, italic: true }));
        i = close + (dbl ? 2 : 1);
        continue;
      }
    }
    if (ch === "~") {
      buf += "\u00a0";
      i++;
      continue;
    }
    if (ch === "`" && s[i + 1] === "`") {
      buf += "“";
      i += 2;
      continue;
    }
    if (ch === "'" && s[i + 1] === "'") {
      buf += "”";
      i += 2;
      continue;
    }
    if (ch === "-" && s.startsWith("---", i)) {
      buf += "—";
      i += 3;
      continue;
    }
    if (ch === "-" && s[i + 1] === "-") {
      buf += "–";
      i += 2;
      continue;
    }
    if (ch === "{") {
      const g = readBraced(s, i);
      if (g) {
        const inner = g.content;
        const m = /^\s*\\(bf|bfseries|em|it|itshape|tt)\b\s*/.exec(inner);
        flush();
        if (m) out.push(...latexInline(inner.slice(m[0].length), { ...style, bold: style.bold || m[1].startsWith("bf"), italic: style.italic || m[1] === "em" || m[1].startsWith("it") }));
        else out.push(...latexInline(inner, style));
        i = g.end;
        continue;
      }
      i++;
      continue;
    }
    if (ch === "}") {
      i++;
      continue;
    }
    if (ch === "\\") {
      const next = s[i + 1];
      if (next && TEXT_ESCAPES[next] !== undefined && !/[A-Za-z]/.test(next)) {
        buf += next === "\\" ? " " : TEXT_ESCAPES[next];
        i += 2;
        continue;
      }
      if (next === "(" || next === "[") {
        const close = s.indexOf(next === "(" ? "\\)" : "\\]", i + 2);
        if (close > i) {
          flush();
          out.push(text(mathToText(s.slice(i + 2, close)), { ...style, italic: true }));
          i = close + 2;
          continue;
        }
      }
      const m = /^\\([A-Za-z@]+)(\*?)/.exec(s.slice(i));
      if (!m) {
        i++;
        continue;
      }
      const name = m[1];
      let j = skipOpt(s, i + m[0].length);
      while (s[j] === " " && s[j + 1] === "{") j++;
      const arg = readBraced(s, j);
      const after = arg ? arg.end : j;
      if (/^(cite[tp]?|citealp|citealt|Cite[tp]?|parencite|textcite|autocite|footcite|citeauthor|citeyear|supercite)$/.test(name) && arg) {
        flush();
        out.push({ kind: "cite", keys: arg.content.split(",").map((k) => k.trim()).filter(Boolean), textual: /^(citet|Citet|textcite|citeauthor)$/.test(name) });
        i = after;
        continue;
      }
      if (/^(ref|eqref|autoref|cref|Cref|pageref)$/.test(name) && arg) {
        flush();
        const key = arg.content.split(",")[0].trim();
        if (name === "eqref") out.push(text("(", style), { kind: "ref", key }, text(")", style));
        else if (/^(autoref|cref|Cref)$/.test(name)) out.push({ kind: "ref", key: `@auto:${key}` });
        else out.push({ kind: "ref", key });
        i = after;
        continue;
      }
      if (/^(textbf|mathbf|bm)$/.test(name) && arg) {
        flush();
        out.push(...latexInline(arg.content, { ...style, bold: true }));
        i = after;
        continue;
      }
      if (/^(emph|textit|textsl)$/.test(name) && arg) {
        flush();
        out.push(...latexInline(arg.content, { ...style, italic: !style.italic }));
        i = after;
        continue;
      }
      if (/^(texttt|code|verb)$/.test(name) && arg) {
        flush();
        out.push(text(arg.content.replace(/\\([_%&#$])/g, "$1"), { ...style, mono: true }));
        i = after;
        continue;
      }
      if (name === "url" && arg) {
        buf += arg.content;
        i = after;
        continue;
      }
      if (name === "href" && arg) {
        const second = readBraced(s, arg.end);
        flush();
        out.push(...latexInline(second ? second.content : arg.content, style));
        i = second ? second.end : after;
        continue;
      }
      if (name === "footnote" && arg) {
        flush();
        out.push(text(" (", style), ...latexInline(arg.content, style), text(")", style));
        i = after;
        continue;
      }
      if (DROP_WITH_ARG.has(name)) {
        i = after;
        continue;
      }
      if (SIMPLE_WORDS[name] !== undefined) {
        buf += SIMPLE_WORDS[name];
        i = i + m[0].length;
        if (s[i] === "{" && s[i + 1] === "}") i += 2;
        continue;
      }
      if (arg) {
        // Unknown macro with an argument: keep its content (e.g. \textsc{...}, \mbox{...}).
        flush();
        out.push(...latexInline(arg.content, style));
        i = after;
        continue;
      }
      i += m[0].length;
      continue;
    }
    buf += ch === "\n" ? " " : ch;
    i++;
  }
  flush();
  // Merge whitespace across runs.
  return out
    .map((r) => (r.kind === "text" ? { ...r, text: r.text.replace(/[ \t\n]+/g, " ") } : r))
    .filter((r) => r.kind !== "text" || r.text.length > 0);
}

function findEnvEnd(s: string, name: string, from: number): number {
  const begin = `\\begin{${name}}`;
  const end = `\\end{${name}}`;
  let depth = 1;
  let i = from;
  while (i < s.length) {
    const b = s.indexOf(begin, i);
    const e = s.indexOf(end, i);
    if (e < 0) return -1;
    if (b >= 0 && b < e) {
      depth++;
      i = b + begin.length;
    } else {
      depth--;
      if (depth === 0) return e;
      i = e + end.length;
    }
  }
  return -1;
}

const MATH_ENVS = new Set(["equation", "equation*", "align", "align*", "gather", "gather*", "multline", "multline*", "eqnarray", "eqnarray*", "displaymath", "flalign", "flalign*"]);
const LIST_ENVS = new Set(["itemize", "enumerate", "description"]);
const FLOAT_FIG = new Set(["figure", "figure*", "wrapfigure", "subfigure"]);
const FLOAT_TAB = new Set(["table", "table*"]);
const SKIP_ENVS = new Set(["tikzpicture", "algorithm", "algorithmic", "algorithm2e", "thebibliography", "comment", "CCSXML", "teaserfigure"]);
const CODE_ENVS = new Set(["verbatim", "lstlisting", "minted", "Verbatim"]);

function labelIn(s: string): string | undefined {
  return /\\label\{([^}]+)\}/.exec(s)?.[1];
}

function captionIn(s: string): Run[] {
  const idx = s.search(/\\caption(?:of\{[^}]*\})?\s*(\[[^\]]*\])?\s*\{/);
  if (idx < 0) return [];
  const open = s.indexOf("{", s.indexOf("\\caption", idx) + 8);
  const g = readBraced(s, s[open] === "{" ? open : s.indexOf("{", open));
  return g ? latexInline(g.content) : [];
}

function parseTabular(s: string): Run[][][] {
  const m = /\\begin\{(tabular\*?|tabularx|longtable)\}/.exec(s);
  if (!m) return [];
  let i = m.index + m[0].length;
  if (m[1] === "tabular*" || m[1] === "tabularx") {
    const g = readBraced(s, i);
    if (g) i = g.end;
  }
  i = skipOpt(s, i);
  const spec = readBraced(s, i);
  if (spec) i = spec.end;
  const end = findEnvEnd(s, m[1], i);
  const inner = s.slice(i, end < 0 ? s.length : end);
  return inner
    .replace(/\\(toprule|midrule|bottomrule|hline|cmidrule(\([^)]*\))?\{[^}]*\}|cline\{[^}]*\}|endhead|endfirsthead|endfoot)/g, "")
    .split(/\\\\(?:\[[^\]]*\])?/)
    .map((row) => row.trim())
    .filter(Boolean)
    .map((row) =>
      row.split(/(?<!\\)&/).map((cell) => {
        const mc = /^\s*\\multicolumn\{\d+\}\{[^}]*\}\{([\s\S]*)\}\s*$/.exec(cell);
        return latexInline((mc ? mc[1] : cell).trim());
      }),
    );
}

function graphicIn(s: string): string | undefined {
  return /\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/.exec(s)?.[1]?.trim();
}

export function latexBlocks(src: string): Block[] {
  const s = stripComments(src);
  const blocks: Block[] = [];
  let para = "";
  const flushPara = () => {
    const t = para.trim();
    if (t) {
      const runs = latexInline(t);
      if (runs.some((r) => r.kind !== "text" || r.text.trim())) blocks.push({ type: "para", runs });
    }
    para = "";
  };
  let i = 0;
  while (i < s.length) {
    if (s[i] === "\n") {
      // blank line → paragraph break
      const m = /^\n[ \t]*\n/.exec(s.slice(i));
      if (m) {
        flushPara();
        i += m[0].length;
        continue;
      }
    }
    if (s[i] === "\\") {
      const rest = s.slice(i);
      const sec = /^\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(\[[^\]]*\])?\s*\{/.exec(rest);
      if (sec) {
        flushPara();
        const g = readBraced(s, i + sec[0].length - 1);
        if (g) {
          const level = { part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4 }[sec[1]]!;
          let end = g.end;
          const lab = /^\s*\\label\{([^}]+)\}/.exec(s.slice(end));
          if (lab) end += lab[0].length;
          blocks.push({ type: "heading", level, runs: latexInline(g.content), numbered: sec[2] !== "*" && level <= 3, label: lab?.[1] });
          i = end;
          continue;
        }
      }
      const env = /^\\begin\{([^}]+)\}/.exec(rest);
      if (env) {
        const name = env[1];
        const contentStart = i + env[0].length;
        const endIdx = findEnvEnd(s, name, contentStart);
        if (endIdx >= 0) {
          const content = s.slice(contentStart, endIdx);
          const after = endIdx + `\\end{${name}}`.length;
          if (MATH_ENVS.has(name) || name === "split") {
            flushPara();
            blocks.push({ type: "equation", text: mathToText(content), numbered: !name.endsWith("*") && name !== "displaymath", label: labelIn(content) });
            i = after;
            continue;
          }
          if (LIST_ENVS.has(name)) {
            flushPara();
            const items = content
              .split(/\\item\b/)
              .slice(1)
              .map((it) => latexInline(it.replace(/^\s*\[([^\]]*)\]/, "$1: ").trim()));
            blocks.push({ type: "list", ordered: name === "enumerate", items });
            i = after;
            continue;
          }
          if (FLOAT_FIG.has(name)) {
            flushPara();
            const image = graphicIn(content);
            blocks.push({ type: "figure", caption: captionIn(content), image, label: labelIn(content), placeholder: image ? undefined : "[Figure]" });
            i = after;
            continue;
          }
          if (FLOAT_TAB.has(name) || /^(tabular|tabularx|longtable)/.test(name)) {
            flushPara();
            const rows = parseTabular(FLOAT_TAB.has(name) ? content : s.slice(i, after));
            blocks.push({ type: "table", caption: captionIn(content), rows, label: labelIn(content) });
            i = after;
            continue;
          }
          if (CODE_ENVS.has(name)) {
            flushPara();
            blocks.push({ type: "code", text: content.replace(/^\[[^\]]*\]/, "").replace(/^\{[^}]*\}/, "").trim() });
            i = after;
            continue;
          }
          if (SKIP_ENVS.has(name)) {
            flushPara();
            if (name !== "comment" && name !== "CCSXML") blocks.push({ type: "para", runs: [text(`[${name} omitted in Word export]`, { italic: true })] });
            i = after;
            continue;
          }
          if (/^(theorem|lemma|proposition|corollary|definition|remark|proof|example|assumption)\*?$/.test(name)) {
            flushPara();
            const title = name.replace(/\*$/, "");
            const runs = [text(`${title[0].toUpperCase()}${title.slice(1)}. `, { bold: title !== "proof", italic: title === "proof" }), ...latexInline(content.replace(/^\s*\[[^\]]*\]/, ""))];
            blocks.push({ type: "para", runs });
            i = after;
            continue;
          }
          // Transparent environments (center, minipage, quote, ...): recurse.
          flushPara();
          blocks.push(...latexBlocks(content.replace(/^\s*(\[[^\]]*\]|\{[^}]*\})*/, "")));
          i = after;
          continue;
        }
      }
      const display = /^\\\[([\s\S]*?)\\\]/.exec(rest);
      if (display) {
        flushPara();
        blocks.push({ type: "equation", text: mathToText(display[1]), numbered: false });
        i += display[0].length;
        continue;
      }
      if (/^\\(maketitle|tableofcontents|newpage|clearpage|appendix|centering|noindent|medskip|bigskip|smallskip|raggedbottom)\b/.test(rest)) {
        i += /^\\[A-Za-z]+/.exec(rest)![0].length;
        continue;
      }
    }
    if (s.startsWith("$$", i)) {
      const close = s.indexOf("$$", i + 2);
      if (close > 0) {
        flushPara();
        blocks.push({ type: "equation", text: mathToText(s.slice(i + 2, close)), numbered: false });
        i = close + 2;
        continue;
      }
    }
    para += s[i];
    i++;
  }
  flushPara();
  return blocks;
}

export function latexManuscript(files: Map<string, string>, main: string, blind: boolean): ManuscriptDoc {
  const flat = flattenLatex(files, main).text;
  const { data } = extractLatexTemplateData(flat, blind);
  const parts = splitDocument(flat);
  void parts;
  const bib = new Map<string, BibEntry>();
  for (const [p, c] of files) if (p.endsWith(".bib")) for (const e of parseBibtex(c)) bib.set(e.key, e);
  return {
    title: latexInline(data.title).map((r) => (r.kind === "text" ? r.text : "")).join("").trim(),
    authors: blind ? [{ name: "Anonymous Author(s)" }] : data.authors,
    abstract: latexInline(data.abstract),
    keywords: data.keywords,
    blocks: latexBlocks(data.body),
    appendix: data.appendix ? latexBlocks(data.appendix) : [],
    acknowledgments: !blind && data.acknowledgments ? latexInline(data.acknowledgments) : undefined,
    bib,
  };
}

// ───────────────────────────── Typst ─────────────────────────────

function typstContent(arg: string | undefined): string {
  if (!arg) return "";
  const t = arg.trim();
  if (t.startsWith("[") && t.endsWith("]")) return t.slice(1, -1);
  return unquote(t) ?? "";
}

/** Inline Typst markup → runs. */
export function typstInline(src: string, labels: Set<string>, style: { bold?: boolean; italic?: boolean } = {}): Run[] {
  const out: Run[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push(text(buf.replace(/\s+/g, " "), { ...style }));
    buf = "";
  };
  let i = 0;
  const s = src;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length) {
      buf += s[i + 1] === "\n" ? " " : s[i + 1];
      i += 2;
      continue;
    }
    if (ch === "*" || ch === "_") {
      const close = s.indexOf(ch, i + 1);
      if (close > i) {
        flush();
        out.push(...typstInline(s.slice(i + 1, close), labels, ch === "*" ? { ...style, bold: true } : { ...style, italic: !style.italic }));
        i = close + 1;
        continue;
      }
    }
    if (ch === "`") {
      const close = s.indexOf("`", i + 1);
      if (close > i) {
        flush();
        out.push(text(s.slice(i + 1, close), { ...style, mono: true }));
        i = close + 1;
        continue;
      }
    }
    if (ch === "$") {
      const close = s.indexOf("$", i + 1);
      if (close > i) {
        flush();
        out.push(text(s.slice(i + 1, close).trim(), { ...style, italic: true }));
        i = close + 1;
        continue;
      }
    }
    if (ch === "@") {
      const m = /^@([A-Za-z0-9_:.\-]*[A-Za-z0-9_])/.exec(s.slice(i));
      if (m) {
        flush();
        if (labels.has(m[1])) out.push({ kind: "ref", key: m[1] });
        else {
          // Merge adjacent citations "@a @b" into one group.
          const prev = out[out.length - 1];
          if (prev && prev.kind === "cite") prev.keys.push(m[1]);
          else out.push({ kind: "cite", keys: [m[1]] });
        }
        i += m[0].length;
        continue;
      }
    }
    if (ch === "<") {
      const m = /^<[A-Za-z0-9_:.\-]+>/.exec(s.slice(i));
      if (m) {
        i += m[0].length;
        continue;
      }
    }
    if (ch === "#") {
      const m = /^#([A-Za-z_][\w.-]*)/.exec(s.slice(i));
      if (m) {
        const name = m[1];
        let j = i + m[0].length;
        let args = "";
        if (s[j] === "(") {
          const g = readTypstGroup(s, j);
          if (g) {
            args = g.content;
            j = g.end;
          }
        }
        let body: string | undefined;
        if (s[j] === "[") {
          const g = readTypstGroup(s, j);
          if (g) {
            body = g.content;
            j = g.end;
          }
        }
        flush();
        if (name === "cite") {
          const key = /<([^>]+)>/.exec(args)?.[1];
          if (key) out.push({ kind: "cite", keys: [key] });
        } else if (name === "ref") {
          const key = /<([^>]+)>/.exec(args)?.[1];
          if (key) out.push({ kind: "ref", key });
        } else if (name === "strong") out.push(...typstInline(body ?? typstContent(args), labels, { ...style, bold: true }));
        else if (name === "emph") out.push(...typstInline(body ?? typstContent(args), labels, { ...style, italic: true }));
        else if (name === "link") out.push(...(body ? typstInline(body, labels, style) : [text(unquote(args.split(",")[0]) ?? "", style)]));
        else if (name === "footnote") out.push(text(" (", style), ...typstInline(body ?? typstContent(args), labels, style), text(")", style));
        else if (body) out.push(...typstInline(body, labels, style));
        i = j;
        continue;
      }
    }
    buf += ch === "\n" ? " " : ch;
    i++;
  }
  flush();
  return out.filter((r) => r.kind !== "text" || r.text.length > 0);
}

export function typstManuscript(files: Map<string, string>, main: string, blind: boolean): ManuscriptDoc {
  const raw = files.get(main) ?? "";
  // Inline #include "x.typ" files.
  const src = stripTypstComments(raw).replace(/^\s*#include\s+"([^"]+)"\s*$/gm, (_m, p: string) => stripTypstComments(files.get(p) ?? ""));
  const labels = new Set([...src.matchAll(/<([A-Za-z0-9_:.\-]+)>/g)].map((m) => m[1]));
  let title = "Untitled Paper";
  let authors: Author[] = [];
  let abstract: Run[] = [];
  let keywords: string[] = [];
  let body = src;
  const show = /#show:\s*paper\.with\(/.exec(src);
  if (show) {
    const open = show.index + show[0].length - 1;
    const g = readTypstGroup(src, open);
    if (g) {
      title = typstInline(typstContent(namedArg(g.content, "title")), labels)
        .map((r) => (r.kind === "text" ? r.text : ""))
        .join("")
        .trim() || title;
      abstract = typstInline(typstContent(namedArg(g.content, "abstract")), labels);
      const kw = namedArg(g.content, "keywords") ?? "";
      keywords = [...kw.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((m) => m[1]);
      const au = namedArg(g.content, "authors") ?? "";
      authors = [...au.matchAll(/\(([^()]*name:[^()]*)\)/g)].map((m) => ({
        name: unquote(namedArg(m[1], "name")) ?? "",
        affiliation: unquote(namedArg(m[1], "affiliation")),
        email: unquote(namedArg(m[1], "email")),
      }));
      body = src.slice(g.end);
    }
  }
  const blocks: Block[] = [];
  const appendix: Block[] = [];
  let target = blocks;
  let acknowledgments: Run[] | undefined;
  const lines = body.split("\n");
  let para: string[] = [];
  const flush = () => {
    const t = para.join("\n").trim();
    if (t) target.push({ type: "para", runs: typstInline(t, labels) });
    para = [];
  };
  let inAck = false;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    if (/^#(set|show|import|let|pagebreak|counter|v|h|outline|bibliography)\b/.test(trimmed)) {
      flush();
      if (/^#counter\(heading\)\.update\(0\)/.test(trimmed)) target = appendix;
      // skip multi-line calls
      let depth = (trimmed.match(/\(/g) ?? []).length - (trimmed.match(/\)/g) ?? []).length;
      while (depth > 0 && li + 1 < lines.length) {
        li++;
        depth += (lines[li].match(/\(/g) ?? []).length - (lines[li].match(/\)/g) ?? []).length;
      }
      continue;
    }
    const heading = /^(=+)\s+(.*?)(\s*<([A-Za-z0-9_:.\-]+)>)?\s*$/.exec(trimmed);
    const ackHeading = /^#heading\(numbering:\s*none\)\[(.*)\]/.exec(trimmed);
    if (heading || ackHeading) {
      flush();
      const htext = heading ? heading[2] : ackHeading![1];
      if (/^acknowledge?ments?$/i.test(htext.trim())) {
        inAck = true;
        if (blind) acknowledgments = undefined;
        continue;
      }
      inAck = false;
      target.push({ type: "heading", level: heading ? heading[1].length : 1, runs: typstInline(htext, labels), numbered: !!heading, label: heading?.[4] });
      continue;
    }
    if (inAck) {
      if (!blind) acknowledgments = [...(acknowledgments ?? []), ...typstInline(trimmed + " ", labels)];
      continue;
    }
    const list = /^([-+])\s+(.*)$/.exec(trimmed);
    if (list) {
      flush();
      const ordered = list[1] === "+";
      const prev = target[target.length - 1];
      const item = typstInline(list[2], labels);
      if (prev && prev.type === "list" && prev.ordered === ordered) prev.items.push(item);
      else target.push({ type: "list", ordered, items: [item] });
      continue;
    }
    if (/^\$\s/.test(trimmed)) {
      flush();
      let eq = trimmed;
      while (!/\s\$\s*(<[^>]+>)?\s*$/.test(eq) && li + 1 < lines.length) eq += " " + lines[++li].trim();
      const label = /<([^>]+)>\s*$/.exec(eq)?.[1];
      target.push({ type: "equation", text: eq.replace(/<[^>]+>\s*$/, "").trim().replace(/^\$|\$$/g, "").trim(), numbered: true, label });
      continue;
    }
    if (/^#figure\(/.test(trimmed)) {
      flush();
      let chunk = lines.slice(li).join("\n");
      const call = findTypstCalls(chunk, "figure")[0];
      if (call) {
        const consumed = chunk.slice(0, call.end);
        const label = /^\s*<([^>]+)>/.exec(chunk.slice(call.end))?.[1];
        li += consumed.split("\n").length - 1 + (label ? 0 : 0);
        chunk = call.args;
        const caption = typstInline(typstContent(namedArg(chunk, "caption")), labels);
        const img = /image\(\s*"([^"]+)"/.exec(chunk)?.[1];
        const tableCall = findTypstCalls(chunk.startsWith("table") ? "#" + chunk : chunk.replace(/(^|[^#\w])table\(/, "$1#table("), "table")[0];
        if (tableCall) {
          const colsArg = namedArg(tableCall.args, "columns") ?? "1";
          const ncols = /^\d+$/.test(colsArg.trim()) ? Number(colsArg.trim()) : (colsArg.match(/,/g)?.length ?? 0) + 1;
          const cells: string[] = [];
          for (let k = 0; k < tableCall.args.length; k++) {
            if (tableCall.args[k] === "[") {
              const g = readTypstGroup(tableCall.args, k);
              if (g) {
                cells.push(g.content);
                k = g.end - 1;
              }
            }
          }
          const rows: Run[][][] = [];
          for (let r = 0; r < cells.length; r += ncols) rows.push(cells.slice(r, r + ncols).map((c) => typstInline(c, labels)));
          target.push({ type: "table", caption, rows, label });
        } else {
          target.push({ type: "figure", caption, image: img, label, placeholder: img ? undefined : "[Figure]" });
        }
        continue;
      }
    }
    para.push(line);
  }
  flush();
  const bib = new Map<string, BibEntry>();
  for (const [p, c] of files) if (p.endsWith(".bib")) for (const e of parseBibtex(c)) bib.set(e.key, e);
  return { title, authors: blind ? [{ name: "Anonymous Author(s)" }] : authors, abstract, keywords, blocks, appendix, acknowledgments, bib };
}

// ───────────────────────────── references ─────────────────────────────

export function formatReference(e: BibEntry | undefined, key: string): string {
  if (!e) return `${key} (reference not found in the bibliography)`;
  const f = e.fields;
  const authors = bibEntryAuthors(f);
  const who = authors.length > 6 ? `${authors.slice(0, 6).join(", ")}, et al.` : authors.join(", ");
  const venue = cleanBibValue(f.journal ?? f.booktitle ?? f.publisher ?? f.school ?? f.institution ?? f.howpublished ?? "");
  const title = cleanBibValue(f.title ?? "");
  const year = cleanBibValue(f.year ?? "");
  const tail = [venue, f.volume && `vol. ${cleanBibValue(f.volume)}`, f.pages && `pp. ${cleanBibValue(f.pages).replace("--", "–")}`, year].filter(Boolean).join(", ");
  const doi = f.doi ? ` https://doi.org/${cleanBibValue(f.doi)}` : f.eprint ? ` arXiv:${cleanBibValue(f.eprint)}` : f.url ? ` ${cleanBibValue(f.url)}` : "";
  return `${who ? `${who}. ` : ""}${title ? `${title}. ` : ""}${tail}${tail ? "." : ""}${doi}`.trim();
}

export function authorYearLabel(e: BibEntry | undefined, key: string): { author: string; year: string } {
  if (!e) return { author: key, year: "n.d." };
  const authors = bibEntryAuthors(e.fields).map((a) => a.split(",")[0].trim());
  const author = authors.length === 0 ? key : authors.length === 1 ? authors[0] : authors.length === 2 ? `${authors[0]} and ${authors[1]}` : `${authors[0]} et al.`;
  return { author, year: cleanBibValue(e.fields.year ?? "n.d.") };
}
