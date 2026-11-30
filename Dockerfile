# Image pour l'offre « Souverain » (installation sur site ou cloud dédié).
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
RUN corepack enable
COPY --from=build /app /app
EXPOSE 3000
CMD ["sh", "-c", "pnpm db:migrate && pnpm start"]
