"""Parsers that turn TeX / BibTeX / Typst output into structured diagnostics."""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass

# `./main.tex:12: Undefined control sequence.` (emitted with -file-line-error)
_FILE_LINE_ERROR = re.compile(r"^(?:\./)?(?P<file>[^:\n]+\.(?:tex|sty|cls|bbl|ltx|bib)):(?P<line>\d+): (?P<msg>.+)$")
# `! LaTeX Error: File `foo.sty' not found.`
_BANG_ERROR = re.compile(r"^! (?P<msg>.+)$")
# `l.42 \foo` – the line hint that follows a `!` error
_LINE_HINT = re.compile(r"^l\.(?P<line>\d+)")
_LATEX_WARNING = re.compile(
    r"^(?:LaTeX|Package (?P<pkg>[\w-]+)|Class (?P<cls>[\w-]+)) Warning: (?P<msg>.+?)(?: on input line (?P<line>\d+))?\.?$"
)
_OVERFULL = re.compile(r"^(?P<kind>Overfull|Underfull) \\(?P<box>[hv])box \((?P<amount>[^)]+)\) .*?lines? (?P<line>\d+)")
_OUTPUT_WRITTEN = re.compile(r"Output written on .*?\((?P<pages>\d+) pages?")
_TYPST_SHORT = re.compile(r"^(?P<file>[^:\n]+):(?P<line>\d+):(?P<col>\d+): (?P<sev>error|warning): (?P<msg>.+)$")


@dataclass
class Diagnostic:
    severity: str  # "error" | "warning" | "info"
    message: str
    file: str | None = None
    line: int | None = None
    column: int | None = None
    source: str = "latex"

    def to_dict(self) -> dict:
        return asdict(self)


def _unwrap_log(log: str) -> list[str]:
    # max_print_line is raised in the sandbox env, but logs produced elsewhere
    # may still be hard-wrapped at 79 chars; re-join those continuations.
    lines = log.splitlines()
    out: list[str] = []
    for line in lines:
        if out and len(out[-1]) == 79:
            out[-1] = out[-1] + line
        else:
            out.append(line)
    return out


def parse_latex_log(log: str, main: str = "main.tex") -> list[Diagnostic]:
    diags: list[Diagnostic] = []
    seen: set[tuple] = set()
    lines = _unwrap_log(log)
    i = 0
    while i < len(lines):
        line = lines[i]
        m = _FILE_LINE_ERROR.match(line)
        if m:
            d = Diagnostic("error", m.group("msg").strip(), m.group("file"), int(m.group("line")))
            key = (d.file, d.line, d.message)
            if key not in seen:
                seen.add(key)
                diags.append(d)
            i += 1
            continue
        m = _BANG_ERROR.match(line)
        if m:
            msg = m.group("msg").strip()
            err_line = None
            for j in range(i + 1, min(i + 12, len(lines))):
                hint = _LINE_HINT.match(lines[j])
                if hint:
                    err_line = int(hint.group("line"))
                    break
            key = (None, err_line, msg)
            if key not in seen and not any(d.message == msg and d.severity == "error" for d in diags):
                seen.add(key)
                diags.append(Diagnostic("error", msg, None, err_line))
            i += 1
            continue
        m = _LATEX_WARNING.match(line)
        if m:
            msg = m.group("msg").strip()
            ln = int(m.group("line")) if m.group("line") else None
            origin = m.group("pkg") or m.group("cls")
            if origin:
                msg = f"[{origin}] {msg}"
            key = ("w", ln, msg)
            if key not in seen:
                seen.add(key)
                diags.append(Diagnostic("warning", msg, None, ln))
            i += 1
            continue
        m = _OVERFULL.match(line)
        if m:
            msg = f"{m.group('kind')} \\{m.group('box')}box ({m.group('amount')})"
            diags.append(Diagnostic("info" if m.group("kind") == "Underfull" else "warning", msg, None, int(m.group("line"))))
        i += 1
    return diags


def parse_page_count(log: str) -> int | None:
    m = None
    for m in _OUTPUT_WRITTEN.finditer(log):
        pass
    return int(m.group("pages")) if m else None


def parse_bibtex_log(blg: str) -> list[Diagnostic]:
    diags: list[Diagnostic] = []
    for line in blg.splitlines():
        low = line.lower()
        if low.startswith("warning--") or "warn" in low and "biber" in low:
            diags.append(Diagnostic("warning", line.strip(), source="bibtex"))
        elif "error" in low and not low.startswith("(there"):
            diags.append(Diagnostic("error", line.strip(), source="bibtex"))
    return diags


def parse_typst_output(stderr: str) -> list[Diagnostic]:
    diags: list[Diagnostic] = []
    for line in stderr.splitlines():
        m = _TYPST_SHORT.match(line.strip())
        if m:
            diags.append(
                Diagnostic(
                    m.group("sev"),
                    m.group("msg"),
                    m.group("file").lstrip("./"),
                    int(m.group("line")),
                    int(m.group("col")),
                    source="typst",
                )
            )
    return diags


def needs_rerun(log: str) -> bool:
    return bool(
        re.search(r"Rerun to get|Label\(s\) may have changed|There were undefined references|Please rerun LaTeX", log)
    )
