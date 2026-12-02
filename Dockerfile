FROM node:20-bookworm-slim
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate \
 && apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/llm/package.json packages/llm/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @davinci/web build
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0 DATABASE_PATH=/data/davinci.db
VOLUME ["/data"]
EXPOSE 8787
CMD ["pnpm", "--filter", "@davinci/server", "start"]
