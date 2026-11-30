# Image de Demè (offre Souverain : installation chez le client ; voir docs/installation-souverain.md).
# Construction : docker build -t deme --build-arg DEME_VERSION=1.0.0 .
# Commandes : web (par défaut : migrations puis serveur), cron (tâche planifiée), migrate, create-admin.

FROM node:22-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
ENV NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
RUN pnpm build && pnpm build:scripts

FROM node:22-alpine AS run
WORKDIR /app
ARG DEME_VERSION=dev
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1 \
    DEME_EDITION=souverain \
    DEME_VERSION=$DEME_VERSION
# Utilisateur sans privilèges : le serveur ne tourne jamais en root.
RUN addgroup -S deme && adduser -S -G deme deme
COPY --from=build --chown=deme:deme /app/.next/standalone ./
COPY --from=build --chown=deme:deme /app/.next/static ./.next/static
COPY --from=build --chown=deme:deme /app/public ./public
COPY --from=build --chown=deme:deme /app/drizzle ./drizzle
COPY --from=build --chown=deme:deme /app/dist ./dist
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/deme
USER deme
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health > /dev/null || exit 1
ENTRYPOINT ["deme"]
CMD ["web"]
