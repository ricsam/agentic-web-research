# Runtime swap for the r5d-chat research deployment.
#
# The r5d-chat installation runs the /app tree of the accepted image sha256:8cdaa243... (tag sha-302810f), which
# was built on 2026-08-24 from a working tree with uncommitted changes, so main cannot replace it without changing
# the application (r5d-chat-convergence.md). Its image sha256:1020260e... (tag r5d-chat-sha-302810f-bun-1.4.5) is
# that tree on oven/bun:1.4.5.
#
# This image keeps that /app tree and replaces only Playwright and the unused build tool vite in it: playwright
# and playwright-core 1.62.1 with 1.66.1 (Chromium 161, browser revision 1260), and vite 7.3.6 with 7.3.8, each
# exactly as main's bun.lock installs them. vite 7.3.8 declares the same dependencies and peers as 7.3.6, so it
# keeps 7.3.6's links. Everything beneath /app is rebuilt on oven/bun:1.4.5 as before, and /ms-playwright holds
# only Playwright 1.66.1's browsers.
#
# Build it from the repository root: docker build -f deploy/helm/r5d-chat-runtime-swap.Dockerfile .
FROM ghcr.io/ricsam/agentic-web-research@sha256:1020260efbc86d648c157b8cd36471b29cca0da8c6c21bb16ec64cd8df50f819 AS production

# The new packages, from main's frozen install as the repository Dockerfile runs it.
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS packages

WORKDIR /main

COPY package.json bun.lock tsconfig.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/admin/package.json apps/admin/package.json

RUN bun install --frozen-lockfile \
  && mkdir /swap \
  && cp -a node_modules/.bun/playwright@1.66.1 node_modules/.bun/playwright-core@1.66.1 /swap/ \
  && cp -a node_modules/.bun/vite@7.3.8+*/node_modules/vite /swap/vite

# The accepted /app tree with only those packages replaced: the old package directories go, the new ones take
# their place in Bun's store, and the six links that named the old versions name the new ones.
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS app

COPY --from=production /app /app
COPY --from=packages /swap /swap

RUN set -eu \
  && cd /app/node_modules/.bun \
  && old_vite='vite@7.3.6+2ee47c6a4cf30de9' \
  && new_vite='vite@7.3.8+2ee47c6a4cf30de9' \
  && test -d playwright@1.62.1 && test -d playwright-core@1.62.1 && test -d "$old_vite/node_modules/vite" \
  && rm -rf playwright@1.62.1 playwright-core@1.62.1 \
  && mv /swap/playwright@1.66.1 /swap/playwright-core@1.66.1 . \
  && mv "$old_vite" "$new_vite" \
  && rm -rf "$new_vite/node_modules/vite" \
  && mv /swap/vite "$new_vite/node_modules/vite" \
  && rmdir /swap \
  && ln -sfn ../playwright@1.66.1/node_modules/playwright node_modules/playwright \
  && ln -sfn ../playwright-core@1.66.1/node_modules/playwright-core node_modules/playwright-core \
  && ln -sfn "../$new_vite/node_modules/vite" node_modules/vite \
  && ln -sfn "../../$new_vite/node_modules/vite" '@vitejs+plugin-react@5.2.0+15adccde487ea999/node_modules/vite' \
  && ln -sfn ../../../node_modules/.bun/playwright@1.66.1/node_modules/playwright /app/apps/server/node_modules/playwright \
  && ln -sfn "../../../node_modules/.bun/$new_vite/node_modules/vite" /app/apps/admin/node_modules/vite \
  && test -z "$(find /app \( -lname '*playwright@1.62.1*' -o -lname '*playwright-core@1.62.1*' -o -lname '*vite@7.3.6*' \) -print)" \
  && test "$(bun -p "require('/app/apps/server/node_modules/playwright/package.json').version")" = 1.66.1 \
  && test "$(bun -p "require('/app/node_modules/.bun/playwright@1.66.1/node_modules/playwright-core/package.json').version")" = 1.66.1 \
  && test "$(bun -p "require('/app/apps/admin/node_modules/vite/package.json').version")" = 7.3.8

FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18

LABEL org.opencontainers.image.source="https://github.com/ricsam/agentic-web-research"
LABEL org.opencontainers.image.description="Playwright 1.66.1 (Chromium 161) and vite 7.3.8 in the otherwise unchanged /app tree of ghcr.io/ricsam/agentic-web-research@sha256:1020260efbc86d648c157b8cd36471b29cca0da8c6c21bb16ec64cd8df50f819, on Bun 1.4.5"

WORKDIR /app

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl tini \
  && rm -rf /var/lib/apt/lists/*

COPY --from=app /app /app

RUN cd apps/server \
  && bun node_modules/playwright/cli.js install --with-deps chromium \
  && bun -e "const { chromium } = require('playwright'); const browser = await chromium.launch({ headless: true }); await browser.close();" \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

EXPOSE 8080

WORKDIR /app/apps/server

USER bun

ENTRYPOINT ["/usr/bin/tini", "-g", "--"]

CMD ["bun", "src/index.ts"]
