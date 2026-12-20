# syntax=docker/dockerfile:1.7
# Build context: repository root (npm workspaces share one lockfile).
FROM node:22.12-bookworm-slim AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci -w apps/api --include-workspace-root=false --ignore-scripts

FROM deps AS build
COPY apps/api apps/api
RUN npm run build -w apps/api

# Migration/seed image: has the Prisma CLI (dev dependency) and compiled seed.
FROM build AS migrate
WORKDIR /repo/apps/api
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/prisma/seed.js"]

FROM node:22.12-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci -w apps/api --omit=dev --include-workspace-root=false --ignore-scripts && npm cache clean --force
COPY --from=build /repo/apps/api/dist apps/api/dist
WORKDIR /repo/apps/api
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# exec form => node is PID 1 and receives SIGTERM for graceful shutdown
CMD ["node", "dist/src/server.js"]
