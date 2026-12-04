# Phase 2 image: legacy app + dashboard + MCP runtime with Chromium.
# PLAYWRIGHT_VERSION must equal the `playwright` version in package-lock.json.
ARG PLAYWRIGHT_VERSION=1.58.0

# Stage 1: collect every workspace manifest, so any new workspace is installed
# without editing this file and the dependency layer stays cached.
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble AS manifests
WORKDIR /src
COPY apps apps
COPY packages packages
RUN mkdir /manifests \
    && find apps packages -name package.json -not -path '*/node_modules/*' -print0 \
       | xargs -0 -I{} install -D -m 0644 {} /manifests/{}

FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble
ARG PLAYWRIGHT_VERSION
ENV NODE_ENV=production \
    PORT=8080 \
    PUBLIC_PORT=8080
WORKDIR /app

COPY package.json package-lock.json ./
COPY --from=manifests /manifests ./
RUN npm ci --include=dev && npm cache clean --force

# Fail the build if the installed Playwright differs from the browsers in the base image.
RUN node -e "let v;try{v=require('playwright/package.json').version}catch{process.exit(0)};if(v!=='${PLAYWRIGHT_VERSION}'){console.error('playwright '+v+' != base image ${PLAYWRIGHT_VERSION}');process.exit(1)}"

COPY apps apps
COPY packages packages

# Build the dashboard bundle when the workspace defines a build script.
RUN if [ -f apps/dashboard/package.json ] && grep -q '"build"' apps/dashboard/package.json; then \
      npm run build --workspace @seance/dashboard; fi

# One process starts three listeners: the legacy app and the MCP runtime on loopback, and the public
# gateway on PUBLIC_PORT. The gateway applies the origin secret and rate limits once.
# SEANCE_ENABLE_RESET is intentionally not set. Chromium runs with its own sandbox off
# (SEANCE_CHROMIUM_SANDBOX=0 at run time) because the sandbox needs capabilities the unit drops.
# Runs as the image's non-root user; the root filesystem can be read-only (writable /tmp from a tmpfs).
USER pwuser
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PUBLIC_PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "apps/server/src/index.ts"]
