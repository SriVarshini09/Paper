"""Sandboxed execution of TeX Live and Typst.

Defence in depth – every layer assumes the others may fail:
  * the container runs as an unprivileged user, read-only root FS, no egress network,
    all capabilities dropped (see docker-compose.yml);
  * every job gets a fresh private directory that is deleted afterwards;
  * shell escape is disabled (`-no-shell-escape`, `shell_escape=f`) and TeX file
    I/O is restricted to the job directory (`openin_any=p`, `openout_any=p`);
  * per-process rlimits cap CPU time, address space, file size and open files;
  * a wall-clock timeout kills the whole process group;
  * project-supplied build scripts (latexmkrc, Makefile, ...) are never executed.
"""

from __future__ import annotations

import base64
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import PurePosixPath

from .logparse import (
    Diagnostic,
    needs_rerun,
    parse_bibtex_log,
    parse_latex_log,
    parse_page_count,
    parse_typst_output,
)

MAX_FILES = int(os.environ.get("COMPILER_MAX_FILES", "600"))
MAX_TOTAL_BYTES = int(os.environ.get("COMPILER_MAX_TOTAL_BYTES", str(60 * 1024 * 1024)))
MAX_TIMEOUT = int(os.environ.get("COMPILER_MAX_TIMEOUT", "90"))
MEMORY_LIMIT = int(os.environ.get("COMPILER_MEMORY_LIMIT_BYTES", str(2 * 1024 * 1024 * 1024)))
MAX_OUTPUT_FILE = 200 * 1024 * 1024
JOB_ROOT = os.environ.get("COMPILER_JOB_ROOT", tempfile.gettempdir())
TYPST_FONT_PATHS = [p for p in os.environ.get("TYPST_FONT_PATHS", "/usr/share/fonts").split(":") if p]

LATEX_ENGINES = {"pdflatex", "xelatex", "lualatex"}
ENGINES = LATEX_ENGINES | {"typst"}
_SAFE_SEGMENT = re.compile(r"^[A-Za-z0-9._ +\-()\[\]@,=~]+$")


class SandboxError(ValueError):
    """Raised for invalid user input (maps to HTTP 400)."""


@dataclass
class InputFile:
    path: str
    content: str
    encoding: str = "utf8"  # "utf8" | "base64"


@dataclass
class CompileResult:
    ok: bool
    engine: str
    pdf: bytes | None
    log: str
    diagnostics: list[Diagnostic] = field(default_factory=list)
    pages: int | None = None
    duration_ms: int = 0
    timed_out: bool = False


def validate_path(path: str) -> str:
    if not path or len(path) > 300:
        raise SandboxError("invalid file path length")
    if "\\" in path or "\x00" in path:
        raise SandboxError(f"invalid characters in path: {path!r}")
    p = PurePosixPath(path)
    if p.is_absolute() or re.match(r"^[A-Za-z]:", path):
        raise SandboxError(f"absolute paths are not allowed: {path!r}")
    parts = p.parts
    if not parts or any(seg in ("..", ".", "") for seg in parts):
        raise SandboxError(f"path traversal is not allowed: {path!r}")
    for seg in parts:
        if not _SAFE_SEGMENT.match(seg) or seg.startswith("-"):
            raise SandboxError(f"unsupported file name: {path!r}")
    return str(p)


_PRLIMIT = shutil.which("prlimit")


def _with_limits(cmd: list[str], cpu_seconds: int) -> list[str]:
    """Wrap a command with util-linux `prlimit` so rlimits apply to that process only.

    `prlimit` is used instead of `preexec_fn`, which is unsafe in a threaded server.
    """
    if not _PRLIMIT:  # pragma: no cover - only on non-Linux dev machines
        return cmd
    return [
        _PRLIMIT,
        f"--cpu={cpu_seconds}",
        f"--as={MEMORY_LIMIT}",
        f"--fsize={MAX_OUTPUT_FILE}",
        "--nofile=256",
        "--core=0",
        "--",
        *cmd,
    ]


def _run(cmd: list[str], cwd: str, timeout: float, env: dict[str, str]) -> tuple[int, str, bool]:
    proc = subprocess.Popen(
        _with_limits(cmd, max(1, int(timeout) + 1)),
        cwd=cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    try:
        out, _ = proc.communicate(timeout=max(1.0, timeout))
        return proc.returncode, out.decode("utf-8", "replace"), False
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        out, _ = proc.communicate()
        return -9, out.decode("utf-8", "replace"), True


def _sandbox_env(job_dir: str) -> dict[str, str]:
    return {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "HOME": job_dir,
        "TMPDIR": job_dir,
        "LANG": "C.UTF-8",
        "SOURCE_DATE_EPOCH": "0",
        "FORCE_SOURCE_DATE": "1",
        # TeX hardening (kpathsea): no shell escape, file I/O confined to cwd.
        "shell_escape": "f",
        "openin_any": "p",
        "openout_any": "p",
        "max_print_line": "10000",
        "error_line": "254",
        "half_error_line": "238",
        "TEXMFVAR": os.path.join(job_dir, ".texmf-var"),
        "TEXMFCONFIG": os.path.join(job_dir, ".texmf-config"),
    }


def write_files(job_dir: str, files: list[InputFile]) -> None:
    if len(files) > MAX_FILES:
        raise SandboxError(f"too many files (max {MAX_FILES})")
    total = 0
    for f in files:
        rel = validate_path(f.path)
        data = base64.b64decode(f.content, validate=True) if f.encoding == "base64" else f.content.encode("utf-8")
        total += len(data)
        if total > MAX_TOTAL_BYTES:
            raise SandboxError("project too large for compilation")
        dest = os.path.join(job_dir, *PurePosixPath(rel).parts)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as fh:
            fh.write(data)


def _bib_tool(job_dir: str, stem: str) -> str | None:
    if os.path.exists(os.path.join(job_dir, f"{stem}.bcf")):
        return "biber"
    aux = os.path.join(job_dir, f"{stem}.aux")
    if os.path.exists(aux):
        with open(aux, "r", encoding="utf-8", errors="replace") as fh:
            text = fh.read()
        if "\\bibdata" in text:
            return "bibtex"
    return None


def compile_latex(job_dir: str, main: str, engine: str, timeout: float) -> CompileResult:
    stem = PurePosixPath(main).stem
    main_dir = str(PurePosixPath(main).parent)
    workdir = os.path.join(job_dir, *PurePosixPath(main_dir).parts) if main_dir not in ("", ".") else job_dir
    env = _sandbox_env(job_dir)
    deadline = time.monotonic() + timeout
    cmd = [engine, "-no-shell-escape", "-interaction=nonstopmode", "-file-line-error", "-recorder", PurePosixPath(main).name]
    logs: list[str] = []
    diags: list[Diagnostic] = []
    timed_out = False

    def remaining() -> float:
        return deadline - time.monotonic()

    def run_engine() -> str:
        nonlocal timed_out
        _, out, to = _run(cmd, workdir, remaining(), env)
        timed_out = timed_out or to
        logs.append(out)
        log_path = os.path.join(workdir, f"{stem}.log")
        if os.path.exists(log_path):
            with open(log_path, "r", encoding="utf-8", errors="replace") as fh:
                return fh.read()
        return out

    log = run_engine()
    if not timed_out and remaining() > 1:
        tool = _bib_tool(workdir, stem)
        if tool:
            _, out, to = _run([tool, stem], workdir, remaining(), env)
            timed_out = timed_out or to
            logs.append(out)
            blg = os.path.join(workdir, f"{stem}.blg")
            if os.path.exists(blg):
                with open(blg, "r", encoding="utf-8", errors="replace") as fh:
                    diags.extend(parse_bibtex_log(fh.read()))
            if not timed_out and remaining() > 1:
                log = run_engine()
        for _ in range(2):
            if timed_out or remaining() <= 1 or not needs_rerun(log):
                break
            log = run_engine()

    diags = parse_latex_log(log, main) + diags
    pdf_path = os.path.join(workdir, f"{stem}.pdf")
    pdf = None
    if os.path.exists(pdf_path):
        with open(pdf_path, "rb") as fh:
            pdf = fh.read()
    if timed_out:
        diags.insert(0, Diagnostic("error", f"Compilation exceeded the {int(timeout)}s time limit and was stopped."))
    ok = pdf is not None and not timed_out and not any(d.severity == "error" for d in diags)
    return CompileResult(
        ok=ok,
        engine=engine,
        pdf=pdf,
        log=log[-400_000:],
        diagnostics=diags,
        pages=parse_page_count(log),
        timed_out=timed_out,
    )


def compile_typst(job_dir: str, main: str, timeout: float) -> CompileResult:
    env = _sandbox_env(job_dir)
    out_pdf = os.path.join(job_dir, ".paperforge-out.pdf")
    cmd = ["typst", "compile", "--root", job_dir, "--diagnostic-format", "short"]
    for font_path in TYPST_FONT_PATHS:
        if os.path.isdir(font_path):
            cmd += ["--font-path", font_path]
    cmd += [os.path.join(job_dir, *PurePosixPath(main).parts), out_pdf]
    code, out, timed_out = _run(cmd, job_dir, timeout, env)
    diags = parse_typst_output(out.replace(job_dir + os.sep, ""))
    pdf = None
    if code == 0 and os.path.exists(out_pdf):
        with open(out_pdf, "rb") as fh:
            pdf = fh.read()
    if timed_out:
        diags.insert(0, Diagnostic("error", f"Compilation exceeded the {int(timeout)}s time limit.", source="typst"))
    pages = None
    if pdf:
        pages = len(re.findall(rb"/Type\s*/Page[^s]", pdf)) or None
    return CompileResult(ok=pdf is not None and not timed_out, engine="typst", pdf=pdf, log=out, diagnostics=diags, pages=pages, timed_out=timed_out)


def compile_project(engine: str, main: str, files: list[InputFile], timeout: float | None = None) -> CompileResult:
    if engine not in ENGINES:
        raise SandboxError(f"unsupported engine {engine!r}")
    main = validate_path(main)
    if engine == "typst" and not main.endswith(".typ"):
        raise SandboxError("typst main file must end with .typ")
    if engine in LATEX_ENGINES and not main.endswith(".tex"):
        raise SandboxError("LaTeX main file must end with .tex")
    if not any(validate_path(f.path) == main for f in files):
        raise SandboxError(f"main file {main!r} is not part of the upload")
    effective_timeout = min(float(timeout or MAX_TIMEOUT), float(MAX_TIMEOUT))
    started = time.monotonic()
    job_dir = tempfile.mkdtemp(prefix="pf-job-", dir=JOB_ROOT)
    try:
        os.chmod(job_dir, 0o700)
        write_files(job_dir, files)
        if engine == "typst":
            result = compile_typst(job_dir, main, effective_timeout)
        else:
            result = compile_latex(job_dir, main, engine, effective_timeout)
        result.duration_ms = int((time.monotonic() - started) * 1000)
        return result
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)
