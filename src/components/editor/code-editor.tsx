"use client";

import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, indentOnInput } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type DecorationSet,
} from "@codemirror/view";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { languageExtension, languageForPath } from "./languages";
import { visualMode } from "./visual-mode";
import "katex/dist/katex.min.css";
import "./editor.css";

export interface EditorDiagnostic {
  line: number;
  severity: "error" | "warning" | "info";
  message: string;
  source?: string;
  /** Adds an action button in the lint tooltip. */
  action?: { label: string; run: () => void };
}

export interface LineHighlight {
  from: number;
  to: number;
  kind: "proposal" | "comment" | "flash";
}

export interface CodeEditorHandle {
  insertAtCursor(text: string): void;
  getSelection(): { startLine: number; endLine: number; text: string; empty: boolean; cursorLine: number };
  scrollToLine(line: number, select?: boolean): void;
  focus(): void;
}

interface Props {
  path: string;
  value: string;
  readOnly?: boolean;
  visual?: boolean;
  diagnostics?: EditorDiagnostic[];
  highlights?: LineHighlight[];
  citeKeys?: { key: string; title?: string }[];
  labels?: string[];
  onChange?: (value: string) => void;
  onCursorLine?: (line: number) => void;
}

const setHighlights = StateEffect.define<LineHighlight[]>();
const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setHighlights)) {
        const b = new RangeSetBuilder<Decoration>();
        const doc = tr.state.doc;
        const sorted = [...e.value].sort((a, b2) => a.from - b2.from);
        for (const h of sorted) {
          for (let l = Math.max(1, h.from); l <= Math.min(doc.lines, h.to); l++) {
            const line = doc.line(l);
            b.add(line.from, line.from, Decoration.line({ class: `cm-hl-${h.kind}` }));
          }
        }
        deco = b.finish();
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13.5px" },
  ".cm-scroller": { fontFamily: "var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, monospace", lineHeight: "1.6" },
  ".cm-content": { padding: "12px 0" },
  ".cm-gutters": { backgroundColor: "transparent", borderRight: "1px solid var(--border)", color: "var(--muted-foreground)" },
  ".cm-activeLine": { backgroundColor: "color-mix(in oklch, var(--accent) 45%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  "&.cm-focused .cm-cursor": { borderLeftColor: "var(--primary)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "color-mix(in oklch, var(--primary) 22%, transparent) !important" },
  ".cm-tooltip": { backgroundColor: "var(--popover)", color: "var(--popover-foreground)", border: "1px solid var(--border)", borderRadius: "8px" },
  ".cm-panels": { backgroundColor: "var(--card)", color: "var(--foreground)" },
});

function makeCompletion(getKeys: () => { key: string; title?: string }[], getLabels: () => string[], latex: boolean) {
  return (ctx: CompletionContext) => {
    if (latex) {
      const cite = ctx.matchBefore(/\\(cite[a-zA-Z]*|parencite|textcite|autocite)\*?(\[[^\]]*\])*\{[^}]*/);
      if (cite) {
        const lastSep = Math.max(cite.text.lastIndexOf("{"), cite.text.lastIndexOf(","));
        return {
          from: cite.from + lastSep + 1,
          options: getKeys().map<Completion>((k) => ({ label: k.key, detail: k.title?.slice(0, 60), type: "variable" })),
          validFor: /^[\w:.\-]*$/,
        };
      }
      const ref = ctx.matchBefore(/\\(ref|eqref|autoref|cref|Cref|pageref)\{[^}]*/);
      if (ref) {
        return { from: ref.from + ref.text.indexOf("{") + 1, options: getLabels().map<Completion>((l) => ({ label: l, type: "constant" })), validFor: /^[\w:.\-]*$/ };
      }
      return null;
    }
    const at = ctx.matchBefore(/@[\w:.\-]*/);
    if (!at || (at.from === at.to && !ctx.explicit)) return null;
    return {
      from: at.from + 1,
      options: [...getKeys().map<Completion>((k) => ({ label: k.key, detail: k.title?.slice(0, 60), type: "variable" })), ...getLabels().map<Completion>((l) => ({ label: l, type: "constant" }))],
      validFor: /^[\w:.\-]*$/,
    };
  };
}

export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const langComp = useRef(new Compartment());
  const visualComp = useRef(new Compartment());
  const readOnlyComp = useRef(new Compartment());
  const latest = useRef(props);
  const applyingExternal = useRef(false);
  const currentPath = useRef<string | null>(null);

  useEffect(() => {
    latest.current = props;
  });

  const baseExtensions = (path: string): Extension[] => {
    const lang = languageForPath(path);
    return [
      lineNumbers(),
      highlightActiveLineGutter(),
      foldGutter(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      lintGutter(),
      EditorView.lineWrapping,
      highlightField,
      autocompletion({
        override: [makeCompletion(() => latest.current.citeKeys ?? [], () => latest.current.labels ?? [], lang === "latex")],
        icons: false,
      }),
      keymap.of([indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap]),
      langComp.current.of(languageExtension(lang)),
      visualComp.current.of(latest.current.visual ? visualMode(lang) : []),
      readOnlyComp.current.of([EditorState.readOnly.of(!!latest.current.readOnly), EditorView.editable.of(!latest.current.readOnly)]),
      theme,
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !applyingExternal.current) latest.current.onChange?.(u.state.doc.toString());
        if (u.selectionSet || u.docChanged) latest.current.onCursorLine?.(u.state.doc.lineAt(u.state.selection.main.head).number);
      }),
    ];
  };

  // Mount once.
  useEffect(() => {
    if (!host.current) return;
    const state = EditorState.create({ doc: latest.current.value, extensions: baseExtensions(latest.current.path) });
    view.current = new EditorView({ state, parent: host.current });
    currentPath.current = latest.current.path;
    const saved = states.current;
    return () => {
      view.current?.destroy();
      view.current = null;
      saved.clear();
    };
  }, []);

  // Switch file: keep per-file state (undo history, selection).
  useEffect(() => {
    const v = view.current;
    if (!v || currentPath.current === props.path) return;
    if (currentPath.current) states.current.set(currentPath.current, v.state);
    const cached = states.current.get(props.path);
    const next = cached && cached.doc.toString() === props.value ? cached : EditorState.create({ doc: props.value, extensions: baseExtensions(props.path) });
    v.setState(next);
    currentPath.current = props.path;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.path]);

  // External content updates (accepted AI diff, snapshot restore, collaborator reload).
  useEffect(() => {
    const v = view.current;
    if (!v || currentPath.current !== props.path) return;
    const cur = v.state.doc.toString();
    if (cur === props.value) return;
    applyingExternal.current = true;
    const head = Math.min(v.state.selection.main.head, props.value.length);
    v.dispatch({ changes: { from: 0, to: cur.length, insert: props.value }, selection: { anchor: head } });
    applyingExternal.current = false;
  }, [props.value, props.path]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: visualComp.current.reconfigure(props.visual ? visualMode(languageForPath(props.path)) : []) });
  }, [props.visual, props.path]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: readOnlyComp.current.reconfigure([EditorState.readOnly.of(!!props.readOnly), EditorView.editable.of(!props.readOnly)]) });
  }, [props.readOnly]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc;
    const diags: Diagnostic[] = (props.diagnostics ?? [])
      .filter((d) => d.line >= 1 && d.line <= doc.lines)
      .map((d) => {
        const line = doc.line(d.line);
        return {
          from: line.from,
          to: Math.max(line.from, line.to),
          severity: d.severity,
          message: d.message,
          source: d.source,
          actions: d.action ? [{ name: d.action.label, apply: () => d.action!.run() }] : undefined,
        };
      });
    v.dispatch(setDiagnostics(v.state, diags));
  }, [props.diagnostics, props.path, props.value]);

  useEffect(() => {
    view.current?.dispatch({ effects: setHighlights.of(props.highlights ?? []) });
  }, [props.highlights, props.path, props.value]);

  useImperativeHandle(ref, () => ({
    insertAtCursor(text: string) {
      const v = view.current;
      if (!v) return;
      const { from, to } = v.state.selection.main;
      v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
      v.focus();
    },
    getSelection() {
      const v = view.current;
      if (!v) return { startLine: 1, endLine: 1, text: "", empty: true, cursorLine: 1 };
      const { from, to, head } = v.state.selection.main;
      const doc = v.state.doc;
      const startLine = doc.lineAt(from).number;
      const endLine = doc.lineAt(to > from && doc.lineAt(to).from === to ? to - 1 : to).number;
      return { startLine, endLine: Math.max(startLine, endLine), text: doc.sliceString(from, to), empty: from === to, cursorLine: doc.lineAt(head).number };
    },
    scrollToLine(line: number, select = true) {
      const v = view.current;
      if (!v) return;
      const l = v.state.doc.line(Math.max(1, Math.min(line, v.state.doc.lines)));
      v.dispatch({
        selection: select ? { anchor: l.from, head: l.to } : undefined,
        effects: [EditorView.scrollIntoView(l.from, { y: "center" })],
      });
      v.focus();
    },
    focus() {
      view.current?.focus();
    },
  }));

  return <div ref={host} className="h-full min-h-0 overflow-hidden" data-testid="code-editor" />;
});
