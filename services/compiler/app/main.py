"""PaperForge compiler microservice.

POST /compile  – compile a LaTeX or Typst project inside the sandbox.
GET  /health   – liveness + toolchain versions.

Authentication: every request (except /health) must send `X-Compiler-Token`
matching the COMPILER_TOKEN environment variable.
"""

from __future__ import annotations

import base64
import hmac
import os
import shutil
import subprocess
import threading
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from .sandbox import InputFile, SandboxError, compile_project

COMPILER_TOKEN = os.environ.get("COMPILER_TOKEN", "")
MAX_CONCURRENCY = int(os.environ.get("COMPILER_CONCURRENCY", "4"))
_slots = threading.BoundedSemaphore(MAX_CONCURRENCY)

app = FastAPI(title="PaperForge Compiler", version="1.0.0")


class FileIn(BaseModel):
    path: str = Field(min_length=1, max_length=300)
    content: str
    encoding: Literal["utf8", "base64"] = "utf8"


class CompileIn(BaseModel):
    engine: Literal["pdflatex", "xelatex", "lualatex", "typst"]
    main: str = Field(min_length=1, max_length=300)
    files: list[FileIn] = Field(min_length=1)
    timeout: float | None = Field(default=None, gt=0)


class DiagnosticOut(BaseModel):
    severity: str
    message: str
    file: str | None = None
    line: int | None = None
    column: int | None = None
    source: str


class CompileOut(BaseModel):
    ok: bool
    engine: str
    pdf: str | None  # base64
    log: str
    diagnostics: list[DiagnosticOut]
    pages: int | None
    durationMs: int
    timedOut: bool


def require_token(x_compiler_token: str | None = Header(default=None)) -> None:
    if not COMPILER_TOKEN:
        raise HTTPException(status_code=503, detail="COMPILER_TOKEN is not configured on the compiler service")
    if not x_compiler_token or not hmac.compare_digest(x_compiler_token, COMPILER_TOKEN):
        raise HTTPException(status_code=401, detail="invalid compiler token")


def _version(cmd: list[str]) -> str | None:
    if not shutil.which(cmd[0]):
        return None
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=10).stdout
        return out.splitlines()[0] if out else None
    except Exception:  # pragma: no cover
        return None


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "pdflatex": _version(["pdflatex", "--version"]),
        "xelatex": _version(["xelatex", "--version"]),
        "typst": _version(["typst", "--version"]),
        "concurrency": MAX_CONCURRENCY,
    }


@app.post("/compile", response_model=CompileOut, dependencies=[Depends(require_token)])
def compile_endpoint(body: CompileIn) -> CompileOut:
    if not _slots.acquire(timeout=30):
        raise HTTPException(status_code=429, detail="compiler is busy, retry shortly")
    try:
        result = compile_project(
            body.engine,
            body.main,
            [InputFile(f.path, f.content, f.encoding) for f in body.files],
            body.timeout,
        )
    except SandboxError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (ValueError, base64.binascii.Error) as exc:  # bad base64 etc.
        raise HTTPException(status_code=400, detail=f"invalid input: {exc}") from exc
    finally:
        _slots.release()
    return CompileOut(
        ok=result.ok,
        engine=result.engine,
        pdf=base64.b64encode(result.pdf).decode("ascii") if result.pdf else None,
        log=result.log,
        diagnostics=[DiagnosticOut(**d.to_dict()) for d in result.diagnostics],
        pages=result.pages,
        durationMs=result.duration_ms,
        timedOut=result.timed_out,
    )
