# PaperForge web app (Next.js standalone output).
# Build:  docker build -t paperforge-web .
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY scripts/copy-pdf-worker.mjs ./scripts/copy-pdf-worker.mjs
RUN npm ci

FROM deps AS build
WORKDIR /app
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates fonts-dejavu-core && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 app && useradd --system --uid 10001 --gid app --home /app app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/prisma ./prisma
COPY --from=build --chown=app:app /app/node_modules/@prisma/client ./node_modules/@prisma/client
COPY --from=build --chown=app:app /app/node_modules/.prisma ./node_modules/.prisma
# Self-contained Prisma CLI (same version as the app) for `migrate deploy` at startup.
COPY --from=build /app/node_modules/prisma/package.json /tmp/prisma-package.json
RUN PRISMA_VERSION="$(node -p "require('/tmp/prisma-package.json').version")" \
    && npm install --global --omit=dev --no-fund --no-audit "prisma@${PRISMA_VERSION}" \
    && npm cache clean --force && rm /tmp/prisma-package.json
USER app
EXPOSE 3000
# Apply pending migrations, then start the server.
CMD ["sh", "-c", "prisma migrate deploy --schema prisma/schema.prisma && node server.js"]
