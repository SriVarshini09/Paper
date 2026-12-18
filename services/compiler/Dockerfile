# PaperForge sandboxed compiler: TeX Live (pdflatex/xelatex/lualatex + bibtex/biber) and Typst.
FROM debian:trixie-slim

ARG TYPST_VERSION=0.15.1
ARG TARGETARCH
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
      texlive-latex-base texlive-latex-recommended texlive-latex-extra \
      texlive-fonts-recommended texlive-fonts-extra texlive-publishers texlive-science \
      texlive-bibtex-extra texlive-plain-generic texlive-xetex texlive-luatex texlive-pictures biber lmodern \
      fonts-texgyre fonts-liberation fonts-dejavu-core fonts-linuxlibertine \
      python3 python3-venv ca-certificates curl xz-utils util-linux \
    && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/*

RUN set -eux; \
    case "${TARGETARCH:-amd64}" in \
      amd64) T=x86_64-unknown-linux-musl ;; \
      arm64) T=aarch64-unknown-linux-musl ;; \
      *) echo "unsupported arch ${TARGETARCH}"; exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/typst/typst/releases/download/v${TYPST_VERSION}/typst-${T}.tar.xz" -o /tmp/typst.tar.xz; \
    tar -xJf /tmp/typst.tar.xz -C /tmp; \
    install -m 0755 "/tmp/typst-${T}/typst" /usr/local/bin/typst; \
    rm -rf /tmp/typst*; \
    typst --version

WORKDIR /srv
COPY requirements.txt .
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt
ENV PATH="/opt/venv/bin:${PATH}" \
    COMPILER_JOB_ROOT=/jobs \
    TYPST_FONT_PATHS=/usr/share/fonts:/usr/share/texlive/texmf-dist/fonts/opentype

RUN useradd --system --uid 10001 --home-dir /nonexistent --shell /usr/sbin/nologin compiler \
    && mkdir -p /jobs && chown compiler:compiler /jobs && chmod 0700 /jobs
COPY app ./app
COPY tests ./tests

USER compiler
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS http://127.0.0.1:8080/health || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
