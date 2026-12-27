FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/server/package.json apps/server/tsconfig.json ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN npm ci

COPY packages/shared/src ./packages/shared/src
COPY apps/server/src ./apps/server/src

RUN npm run build -w @krikbuzz/shared && npm run build -w @krikbuzz/server

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/

RUN npm ci --omit=dev --workspace=@krikbuzz/shared --workspace=@krikbuzz/server

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY apps/server/drizzle.config.ts ./apps/server/drizzle.config.ts
COPY apps/server/drizzle ./apps/server/drizzle
COPY apps/server/src/db/schema.ts ./apps/server/src/db/schema.ts

EXPOSE 4000
CMD ["node", "apps/server/dist/index.js"]
