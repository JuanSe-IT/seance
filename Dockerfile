# Registro Civil 1999 (legacy demo app)
FROM node:24-slim

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

# Install dependencies first for better layer caching.
# The app runs TypeScript through tsx, so dev dependencies stay installed.
COPY package.json package-lock.json ./
COPY apps/legacy/package.json apps/legacy/
RUN npm ci --workspace @seance/legacy --include-workspace-root --include=dev \
    && npm cache clean --force

COPY apps/legacy apps/legacy

# The reset endpoint stays disabled: SEANCE_ENABLE_RESET is intentionally not set.
USER node
EXPOSE 3000
WORKDIR /app/apps/legacy
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npx", "tsx", "src/index.ts"]
