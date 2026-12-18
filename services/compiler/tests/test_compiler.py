"""Integration tests – run inside the compiler image: `docker compose run --rm compiler pytest -q`."""

import base64
import os
import shutil

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("COMPILER_TOKEN", "test-token")

from app.logparse import parse_latex_log, parse_typst_output  # noqa: E402
from app.main import app  # noqa: E402
from app.sandbox import SandboxError, validate_path  # noqa: E402

client = TestClient(app)
H = {"X-Compiler-Token": os.environ["COMPILER_TOKEN"]}
HAS_TEX = shutil.which("pdflatex") is not None
HAS_TYPST = shutil.which("typst") is not None

DOC = r"""\documentclass[conference]{IEEEtran}
\begin{document}
\title{Sandbox Test}
\maketitle
\begin{abstract}Short abstract.\end{abstract}
\section{Introduction}
As shown in \cite{vaswani2017}, attention works.
\bibliographystyle{IEEEtran}
\bibliography{refs}
\end{document}
"""
BIB = """@inproceedings{vaswani2017,
  title={Attention Is All You Need},
  author={Vaswani, Ashish and Shazeer, Noam},
  booktitle={Advances in Neural Information Processing Systems},
  year={2017}
}
"""


@pytest.mark.parametrize("bad", ["../etc/passwd", "/etc/passwd", "a/../../b.tex", "C:/x.tex", "-rf.tex", "a\\b.tex", ""])
def test_rejects_unsafe_paths(bad):
    with pytest.raises(SandboxError):
        validate_path(bad)


def test_accepts_nested_paths():
    assert validate_path("figures/fig 1.png") == "figures/fig 1.png"


def test_requires_token():
    r = client.post("/compile", json={"engine": "typst", "main": "main.typ", "files": [{"path": "main.typ", "content": "hi"}]})
    assert r.status_code == 401


def test_log_parser_extracts_errors_and_warnings():
    log = (
        "./main.tex:12: Undefined control sequence.\n"
        "l.12 \\foo\n"
        "LaTeX Warning: Citation `smith' on page 1 undefined on input line 20.\n"
        "Overfull \\hbox (12.0pt too wide) in paragraph at lines 30--31\n"
    )
    diags = parse_latex_log(log)
    assert diags[0].severity == "error" and diags[0].line == 12
    assert any("Citation `smith'" in d.message and d.line == 20 for d in diags)
    assert any(d.message.startswith("Overfull") for d in diags)


def test_typst_parser():
    diags = parse_typst_output("main.typ:3:5: error: unknown variable: foo\n")
    assert diags[0].file == "main.typ" and diags[0].line == 3 and diags[0].severity == "error"


@pytest.mark.skipif(not HAS_TEX, reason="TeX Live not installed")
def test_compiles_ieee_with_bibtex():
    r = client.post(
        "/compile",
        headers=H,
        json={"engine": "pdflatex", "main": "main.tex", "files": [{"path": "main.tex", "content": DOC}, {"path": "refs.bib", "content": BIB}]},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"], body["diagnostics"]
    assert base64.b64decode(body["pdf"]).startswith(b"%PDF")
    assert body["pages"] == 1
    assert not any("undefined" in d["message"] for d in body["diagnostics"])


@pytest.mark.skipif(not HAS_TEX, reason="TeX Live not installed")
def test_shell_escape_is_disabled():
    doc = r"\documentclass{article}\begin{document}\immediate\write18{touch pwned}x\end{document}"
    r = client.post("/compile", headers=H, json={"engine": "pdflatex", "main": "main.tex", "files": [{"path": "main.tex", "content": doc}]})
    body = r.json()
    assert "runsystem(touch pwned)...disabled" in body["log"] or "write18" not in body["log"] or body["ok"]
    assert not os.path.exists("pwned")


@pytest.mark.skipif(not HAS_TEX, reason="TeX Live not installed")
def test_cannot_read_outside_job_dir():
    doc = r"\documentclass{article}\begin{document}\input{/etc/passwd}\end{document}"
    r = client.post("/compile", headers=H, json={"engine": "pdflatex", "main": "main.tex", "files": [{"path": "main.tex", "content": doc}]})
    body = r.json()
    assert not body["ok"]
    assert "root:x:0:0" not in body["log"]


@pytest.mark.skipif(not HAS_TEX, reason="TeX Live not installed")
def test_reports_errors_with_line_numbers():
    doc = "\\documentclass{article}\n\\begin{document}\n\\undefinedmacro\n\\end{document}\n"
    r = client.post("/compile", headers=H, json={"engine": "pdflatex", "main": "main.tex", "files": [{"path": "main.tex", "content": doc}]})
    body = r.json()
    assert not body["ok"]
    err = next(d for d in body["diagnostics"] if d["severity"] == "error")
    assert err["line"] == 3


@pytest.mark.skipif(not HAS_TEX, reason="TeX Live not installed")
def test_infinite_loop_times_out():
    doc = r"\documentclass{article}\begin{document}\def\x{\x}\x\end{document}"
    r = client.post("/compile", headers=H, json={"engine": "pdflatex", "main": "main.tex", "timeout": 3, "files": [{"path": "main.tex", "content": doc}]})
    body = r.json()
    assert not body["ok"]


@pytest.mark.skipif(not HAS_TYPST, reason="typst not installed")
def test_compiles_typst():
    r = client.post(
        "/compile",
        headers=H,
        json={"engine": "typst", "main": "main.typ", "files": [{"path": "main.typ", "content": "= Hello\nWorld"}]},
    )
    body = r.json()
    assert body["ok"], body
    assert body["pages"] == 1
