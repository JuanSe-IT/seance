# Registro Civil 1999 (legacy demo app)
FROM node:20-slim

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
CMD ["npx", "tsx", "src/index.ts"]
