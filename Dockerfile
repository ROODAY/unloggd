FROM node:22-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./

# better-sqlite3 includes prebuilt binaries, but its install script needs a compiler.
FROM base AS build
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM base AS deps
RUN npm ci --omit=dev --ignore-scripts

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 DATA_DIR=/data
COPY package.json tsconfig.json LICENSE ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY src ./src
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3414
HEALTHCHECK --interval=30s --start-period=20s --start-interval=1s CMD ["node", "-e", "fetch('http://127.0.0.1:3414/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--import", "tsx", "src/server/main.ts"]
