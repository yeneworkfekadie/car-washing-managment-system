# syntax=docker/dockerfile:1
# CWMS API — multi-stage build for the npm-workspaces monorepo

FROM node:22-alpine AS base
WORKDIR /app

# ---- deps: install all workspace dependencies ----
FROM base AS deps
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci

# ---- build: compile shared package then API ----
FROM deps AS build
COPY packages/shared packages/shared
COPY backend backend
RUN npm run build -w packages/shared \
 && npm run build -w @cwms/backend

# ---- runtime ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/backend/package.json ./backend/package.json
COPY --from=build /app/backend/dist ./backend/dist

EXPOSE 4000
USER node
CMD ["node", "backend/dist/server.js"]
