/**
 * "Visual" editing mode: a live preview layered on the source. Markup is hidden and rendered
 * (headings, emphasis, math via KaTeX, citation chips) except on the line being edited, so the
 * author always edits real LaTeX/Typst — no lossy round-trip.
 */
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import katex from "katex";
import type { EditorLanguage } from "./languages";

class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
  ) {
    super();
  }
  eq(other: MathWidget) {
    return other.tex === this.tex && other.display === this.display;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = this.display ? "cm-vis-math cm-vis-math-display" : "cm-vis-math";
    try {
      el.innerHTML = katex.renderToString(this.tex, { throwOnError: false, displayMode: this.display, strict: "ignore", trust: false, output: "html" });
    } catch {
      el.textContent = this.tex;
    }
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

class ChipWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly kind: "cite" | "ref" | "label",
  ) {
    super();
  }
  eq(other: ChipWidget) {
    return other.label === this.label && other.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-vis-chip cm-vis-chip-${this.kind}`;
    el.textContent = this.label;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

const hide = Decoration.replace({});
const bold = Decoration.mark({ class: "cm-vis-bold" });
const italic = Decoration.mark({ class: "cm-vis-italic" });
const mono = Decoration.mark({ class: "cm-vis-mono" });
const dim = Decoration.mark({ class: "cm-vis-dim" });
const headingLine = (level: number) => Decoration.line({ class: `cm-vis-h cm-vis-h${Math.min(level, 4)}` });

interface Pending {
  from: number;
  to: number;
  deco: Decoration;
}

function latexLine(text: string, offset: number, out: Pending[], lineDecos: Pending[]) {
  // Comments
  const comment = /(?<!\\)%.*$/.exec(text);
  const limit = comment ? comment.index : text.length;
  if (comment) out.push({ from: offset + comment.index, to: offset + text.length, deco: dim });
  const code = text.slice(0, limit);

  const sec = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*\{(.*)\}\s*(\\label\{[^}]*\})?\s*$/.exec(code);
  if (sec) {
    const level = { part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4 }[sec[1]]!;
    lineDecos.push({ from: offset, to: offset, deco: headingLine(level) });
    const open = code.indexOf("{");
    const close = code.lastIndexOf("}", sec[3] ? code.indexOf(sec[3]) : code.length);
    out.push({ from: offset, to: offset + open + 1, deco: hide });
    if (sec[3]) {
      const li = code.indexOf(sec[3]);
      out.push({ from: offset + close, to: offset + li, deco: hide });
      out.push({ from: offset + li, to: offset + li + sec[3].length, deco: Decoration.replace({ widget: new ChipWidget(sec[3].slice(7, -1), "label") }) });
    } else out.push({ from: offset + close, to: offset + close + 1, deco: hide });
    return;
  }

  const patterns: { re: RegExp; apply: (m: RegExpExecArray) => void }[] = [
    {
      re: /\\(textbf|emph|textit|texttt|underline)\{([^{}]*)\}/g,
      apply: (m) => {
        const start = offset + m.index;
        const inner = start + m[1].length + 2;
        out.push({ from: start, to: inner, deco: hide });
        out.push({ from: inner, to: inner + m[2].length, deco: m[1] === "textbf" ? bold : m[1] === "texttt" ? mono : italic });
        out.push({ from: inner + m[2].length, to: inner + m[2].length + 1, deco: hide });
      },
    },
    {
      re: /\\(cite[tp]?|citep\*|citet\*|parencite|textcite|autocite)(\[[^\]]*\])*\{([^}]*)\}/g,
      apply: (m) => out.push({ from: offset + m.index, to: offset + m.index + m[0].length, deco: Decoration.replace({ widget: new ChipWidget(`[${m[3].split(",").map((s) => s.trim()).join(", ")}]`, "cite") }) }),
    },
    {
      re: /\\(ref|eqref|autoref|cref|Cref|label)\{([^}]*)\}/g,
      apply: (m) => out.push({ from: offset + m.index, to: offset + m.index + m[0].length, deco: Decoration.replace({ widget: new ChipWidget(m[1] === "label" ? `#${m[2]}` : `→${m[2]}`, m[1] === "label" ? "label" : "ref") }) }),
    },
    {
      re: /(?<![\\$])\$((?:\\\$|[^$])+?)\$(?!\$)/g,
      apply: (m) => out.push({ from: offset + m.index, to: offset + m.index + m[0].length, deco: Decoration.replace({ widget: new MathWidget(m[1], false) }) }),
    },
    {
      re: /\\\[(.+?)\\\]|\$\$(.+?)\$\$/g,
      apply: (m) => out.push({ from: offset + m.index, to: offset + m.index + m[0].length, deco: Decoration.replace({ widget: new MathWidget(m[1] ?? m[2], true) }) }),
    },
  ];
  const taken: [number, number][] = [];
  for (const p of patterns) {
    p.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = p.re.exec(code))) {
      const a = m.index;
      const b = m.index + m[0].length;
      if (taken.some(([x, y]) => a < y && b > x)) continue;
      taken.push([a, b]);
      p.apply(m);
    }
  }
}

function typstLine(text: string, offset: number, out: Pending[], lineDecos: Pending[]) {
  const comment = /(?<!:)\/\/.*$/.exec(text);
  const limit = comment ? comment.index : text.length;
  if (comment) out.push({ from: offset + comment.index, to: offset + text.length, deco: dim });
  const code = text.slice(0, limit);
  const head = /^(\s*)(=+)\s+/.exec(code);
  if (head) {
    lineDecos.push({ from: offset, to: offset, deco: headingLine(head[2].length) });
    out.push({ from: offset + head[1].length, to: offset + head[0].length, deco: hide });
  }
  const patterns: { re: RegExp; apply: (m: RegExpExecArray) => void }[] = [
    {
      re: /(?<![\\\w])\*([^*\n]+)\*/g,
      apply: (m) => {
        const s = offset + m.index;
        out.push({ from: s, to: s + 1, deco: hide }, { from: s + 1, to: s + 1 + m[1].length, deco: bold }, { from: s + 1 + m[1].length, to: s + 2 + m[1].length, deco: hide });
      },
    },
    {
      re: /(?<![\\\w])_([^_\n]+)_/g,
      apply: (m) => {
        const s = offset + m.index;
        out.push({ from: s, to: s + 1, deco: hide }, { from: s + 1, to: s + 1 + m[1].length, deco: italic }, { from: s + 1 + m[1].length, to: s + 2 + m[1].length, deco: hide });
      },
    },
    {
      re: /@([A-Za-z0-9_:.\-]*[A-Za-z0-9_])/g,
      apply: (m) => out.push({ from: offset + m.index, to: offset + m.index + m[0].length, deco: Decoration.replace({ widget: new ChipWidget(`[${m[1]}]`, "cite") }) }),
    },
    {
      re: /<([A-Za-z0-9_:.\-]+)>/g,
      apply: (m) => out.push({ from: offset + m.index, to: offset + m.index + m[0].length, deco: Decoration.replace({ widget: new ChipWidget(`#${m[1]}`, "label") }) }),
    },
    {
      re: /\$[^$\n]+\$/g,
      apply: (m) => out.push({ from: offset + m.index, to: offset + m.index + m[0].length, deco: Decoration.mark({ class: "cm-vis-typst-math" }) }),
    },
  ];
  const taken: [number, number][] = [];
  for (const p of patterns) {
    p.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = p.re.exec(code))) {
      const a = m.index;
      const b = m.index + m[0].length;
      if (taken.some(([x, y]) => a < y && b > x)) continue;
      if (head && a < head[0].length) continue;
      taken.push([a, b]);
      p.apply(m);
    }
  }
}

function build(view: EditorView, lang: EditorLanguage): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  if (lang !== "latex" && lang !== "typst") return builder.finish();
  const sel = view.state.selection.main;
  const activeFrom = view.state.doc.lineAt(sel.from).number;
  const activeTo = view.state.doc.lineAt(sel.to).number;
  const all: Pending[] = [];
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const marks: Pending[] = [];
      const lineDecos: Pending[] = [];
      if (lang === "latex") latexLine(line.text, line.from, marks, lineDecos);
      else typstLine(line.text, line.from, marks, lineDecos);
      const editing = line.number >= activeFrom && line.number <= activeTo;
      all.push(...lineDecos);
      // On the line being edited keep styling but show the raw markup.
      for (const m of marks) {
        const isReplace = (m.deco.spec as { widget?: unknown }).widget !== undefined || m.deco === hide;
        if (editing && isReplace) continue;
        all.push(m);
      }
      pos = line.to + 1;
    }
  }
  all.sort((a, b) => a.from - b.from || (a.from === a.to ? -1 : 0) - (b.from === b.to ? -1 : 0) || a.to - b.to);
  let lastEnd = -1;
  for (const d of all) {
    const isLine = d.from === d.to;
    if (!isLine && d.from < lastEnd && ((d.deco.spec as { widget?: unknown }).widget !== undefined || d.deco === hide)) continue;
    try {
      builder.add(d.from, d.to, d.deco);
      if (!isLine && ((d.deco.spec as { widget?: unknown }).widget !== undefined || d.deco === hide)) lastEnd = Math.max(lastEnd, d.to);
    } catch {
      // overlapping ranges are skipped
    }
  }
  return builder.finish();
}

export function visualMode(lang: EditorLanguage): Extension {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = build(view, lang);
        }
        update(u: ViewUpdate) {
          if (u.docChanged || u.viewportChanged || u.selectionSet) this.decorations = build(u.view, lang);
        }
      },
      { decorations: (v) => v.decorations },
    ),
    EditorView.contentAttributes.of({ class: "cm-visual" }),
  ];
}
