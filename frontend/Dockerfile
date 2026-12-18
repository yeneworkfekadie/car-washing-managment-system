# syntax=docker/dockerfile:1
# CWMS frontend — build React PWA, serve via nginx with /api proxy

FROM node:22-alpine AS build
WORKDIR /app

# Workspace manifests for npm ci
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci

COPY frontend frontend
RUN npm run build -w @cwms/frontend

FROM nginx:1.27-alpine AS runtime
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
