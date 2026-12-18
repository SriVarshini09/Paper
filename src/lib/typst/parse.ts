/** Minimal Typst source utilities (comment stripping, balanced groups, named-argument extraction). */

/** Replace // and /* *\/ comments with spaces, leaving strings and raw blocks intact. Keeps offsets. */
export function stripTypstComments(src: string): string {
  let out = "";
  let i = 0;
  let inString = false;
  let rawFence = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (rawFence === 0 && !inString && ch === "`") {
      let n = 0;
      while (src[i + n] === "`") n++;
      rawFence = n >= 3 ? n : 1;
      out += src.slice(i, i + n);
      i += n;
      continue;
    }
    if (rawFence > 0) {
      if (ch === "`") {
        let n = 0;
        while (src[i + n] === "`") n++;
        if (n >= rawFence) rawFence = 0;
        out += src.slice(i, i + n);
        i += n;
        continue;
      }
      out += ch;
      i++;
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        out += ch + (next ?? "");
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      out += ch;
      i++;
      continue;
    }
    if (ch === "\\") {
      out += ch + (next ?? "");
      i += 2;
      continue;
    }
    if (ch === "/" && next === "/" && src[i - 1] !== ":") {
      while (i < src.length && src[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      let depth = 0;
      while (i < src.length) {
        if (src[i] === "/" && src[i + 1] === "*") {
          depth++;
          out += "  ";
          i += 2;
          continue;
        }
        if (src[i] === "*" && src[i + 1] === "/") {
          depth--;
          out += "  ";
          i += 2;
          if (depth === 0) break;
          continue;
        }
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }
    if (ch === '"' && /[(\s,:=]/.test(src[i - 1] ?? " ")) inString = true;
    out += ch;
    i++;
  }
  return out;
}

const PAIRS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Reads a balanced (), [] or {} group starting at `open`. Strings are respected. */
export function readTypstGroup(src: string, open: number): { content: string; end: number } | null {
  const opener = src[open];
  const closer = PAIRS[opener];
  if (!closer) return null;
  const stack: string[] = [];
  let inString = false;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === '"' && opener !== "[") {
      inString = true;
      continue;
    }
    if (PAIRS[ch]) stack.push(PAIRS[ch]);
    else if (ch === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return { content: src.slice(open + 1, i), end: i + 1 };
    }
  }
  return null;
}

/** Extracts the raw value of a named argument (`name: value`) from an argument list string. */
export function namedArg(args: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|[,(\\s])${name}\\s*:\\s*`, "g");
  const m = re.exec(args);
  if (!m) return undefined;
  let i = m.index + m[0].length;
  const start = i;
  const ch = args[i];
  if (ch === "(" || ch === "[" || ch === "{") {
    const g = readTypstGroup(args, i);
    return g ? args.slice(start, g.end) : undefined;
  }
  if (ch === '"') {
    i++;
    while (i < args.length && args[i] !== '"') {
      if (args[i] === "\\") i++;
      i++;
    }
    return args.slice(start, i + 1);
  }
  let depth = 0;
  while (i < args.length) {
    const c = args[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) break;
      depth--;
    } else if (c === "," && depth === 0) break;
    i++;
  }
  return args.slice(start, i).trim();
}

export function unquote(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const t = v.trim();
  if (t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/\\(.)/g, "$1");
  if (t.startsWith("[") && t.endsWith("]")) return t.slice(1, -1);
  return t;
}

export interface TypstCall {
  name: string;
  index: number;
  args: string;
  /** trailing content block(s) */
  content: string[];
  end: number;
}

/** Finds `#name(...)` or `#set name(...)` / `#name[...]` calls. */
export function findTypstCalls(src: string, name: string, prefix: "#" | "#set " | "#show " = "#"): TypstCall[] {
  const out: TypstCall[] = [];
  const needle = `${prefix}${name}`;
  let from = 0;
  while (true) {
    const idx = src.indexOf(needle, from);
    if (idx < 0) break;
    const after = src[idx + needle.length];
    if (after && /[A-Za-z0-9_-]/.test(after) && after !== "(" && after !== "[" && after !== ".") {
      from = idx + needle.length;
      continue;
    }
    let i = idx + needle.length;
    let args = "";
    const content: string[] = [];
    if (src[i] === "(") {
      const g = readTypstGroup(src, i);
      if (!g) break;
      args = g.content;
      i = g.end;
    }
    while (src[i] === "[") {
      const g = readTypstGroup(src, i);
      if (!g) break;
      content.push(g.content);
      i = g.end;
    }
    out.push({ name, index: idx, args, content, end: i });
    from = i > idx ? i : idx + needle.length;
  }
  return out;
}

const TYPST_UNITS_TO_IN: Record<string, number> = { in: 1, cm: 1 / 2.54, mm: 1 / 25.4, pt: 1 / 72 };

export function typstLengthToInches(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const m = v.trim().match(/^(-?\d*\.?\d+)\s*(in|cm|mm|pt)$/);
  return m ? Number(m[1]) * TYPST_UNITS_TO_IN[m[2]] : undefined;
}

/** Converts Typst markup to approximate prose for word counting. */
export function typstToPlainText(src: string): string {
  let s = stripTypstComments(src);
  s = s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/\$[^$]*\$/g, " MATH ")
    .replace(/^\s*#(?:set|show|import|include|let)\b.*$/gm, " ");
  // drop figure/table calls entirely (captions are not counted in body word limits)
  for (const name of ["figure", "table", "image", "bibliography", "pagebreak", "v", "h", "outline"]) {
    for (const c of findTypstCalls(s, name).reverse()) s = s.slice(0, c.index) + " " + s.slice(c.end);
  }
  s = s
    .replace(/#[A-Za-z_][\w.-]*\s*(?=\[)/g, " ") // #emph[...] → [...]
    .replace(/#[A-Za-z_][\w.-]*(?:\([^)]*\))?/g, " ")
    .replace(/<[A-Za-z0-9_:.\-]+>/g, " ")
    .replace(/@[A-Za-z0-9_:.\-]+/g, " ")
    .replace(/^\s*=+\s*/gm, " ")
    .replace(/[\[\]*_#{}]/g, " ")
    .replace(/[ \t]+/g, " ");
  return s;
}
