# syntax=docker/dockerfile:1.19
# Application images: --target auth | bbs | bbs-web | ai | platform.
# The shared Node stage installs the workspace once; runtime images get only
# `pnpm deploy --prod` output (auth, bbs), a Rust binary with static assets (bbs-web, ai)
# or static assets and routes (platform).

# Local builds compile from source. Publication supplies named BuildKit contexts
# with exactly the same executable path, even on a runner with an empty cache.
ARG BBS_SOURCE=bbs-binary
ARG AI_SOURCE=ai-binary

# Keep dependency artifacts in ordinary layers. GitHub's BuildKit cache exports
# layers, but leaves cache mounts on the ephemeral runner. Separate the two
# dependency graphs so each keeps its own Cargo features and cache key.
FROM rust:1.95-alpine AS rust-workspace
RUN apk add --no-cache build-base cmake perl protobuf
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY apps/bbs/rust/Cargo.toml apps/bbs/rust/
COPY services/ai/Cargo.toml services/ai/
COPY packages/auth-rust/Cargo.toml packages/auth-rust/
COPY packages/feishu-rust/Cargo.toml packages/feishu-rust/
# These empty library targets let Cargo resolve the workspace without linking
# a placeholder executable. Remove every compiled placeholder before copying
# real sources, even when the checkout has older timestamps than this layer.
RUN for crate in apps/bbs/rust services/ai packages/auth-rust packages/feishu-rust; do \
      mkdir -p "$crate/src" && touch "$crate/src/lib.rs" || exit 1; \
    done

FROM rust-workspace AS bbs-build-rust
RUN cargo build --release --locked --lib -p herkules-bbs \
 && cargo clean --release -p herkules-bbs -p herkules-auth -p herkules-feishu
COPY packages/auth-rust/src packages/auth-rust/src
COPY packages/feishu-rust/src packages/feishu-rust/src
COPY apps/bbs/rust/src apps/bbs/rust/src
RUN cargo build --release --locked -p herkules-bbs

FROM rust-workspace AS ai-build-rust
RUN cargo build --release --locked --lib -p herkules-ai \
 && cargo clean --release -p herkules-ai -p herkules-auth \
 && rm services/ai/src/lib.rs
COPY packages/auth-rust/src packages/auth-rust/src
COPY services/ai/src services/ai/src
COPY services/ai/migrations services/ai/migrations
RUN cargo build --release --locked -p herkules-ai

FROM scratch AS bbs-binary
COPY --from=bbs-build-rust /build/target/release/herkules-bbs /usr/local/bin/

FROM scratch AS ai-binary
COPY --from=ai-build-rust /build/target/release/herkules-ai /usr/local/bin/

FROM ${BBS_SOURCE} AS bbs-executable
FROM ${AI_SOURCE} AS ai-executable

FROM node:24-alpine AS base
RUN npm install -g pnpm@11.24.0
WORKDIR /app

FROM base AS workspace
# Dependencies first, source second: `pnpm fetch` reads only the lockfile (plus the workspace
# settings), so this layer and its store stay cached until pnpm-lock.yaml changes. No cache
# mount on purpose: CI restores layers from the GHA cache but never cache mounts, so the store
# has to live in the layer for the offline install below to find it.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch --ignore-scripts
# Keep the JS install, bundle and package layers warm on Rust-only changes.
COPY --exclude=Cargo.toml --exclude=Cargo.lock --exclude=apps/bbs/rust \
     --exclude=packages/auth-rust --exclude=packages/feishu-rust \
     --exclude=services/ai/Cargo.toml --exclude=services/ai/src --exclude=services/ai/migrations . .
# --ignore-scripts: the root `prepare` (vp config) wires git hooks; nothing to build natively.
RUN pnpm install --offline --frozen-lockfile --ignore-scripts

# Build each runtime and its workspace dependencies in topological order.
FROM workspace AS auth-build
RUN pnpm -r --filter-prod '@herkules/auth...' --filter-prod '@herkules/feishu...' --sort run build
# --ignore-scripts again: `pnpm deploy` otherwise runs the root `prepare` (vp config), which wants git.
RUN pnpm --filter @herkules/auth deploy --prod --legacy --ignore-scripts /out/auth \
 && pnpm --filter @herkules/feishu deploy --prod --legacy --ignore-scripts /out/feishu

FROM workspace AS bbs-build
RUN pnpm -r --filter-prod '@herkules/bbs...' --sort run build

FROM bbs-build AS bbs-package
RUN pnpm --filter @herkules/bbs deploy --prod --legacy --ignore-scripts /out/bbs

FROM workspace AS ai-build
RUN pnpm -r --filter-prod '@herkules/ai...' --sort run build

FROM workspace AS platform-build
RUN pnpm -r --filter-prod '@herkules/web...' --sort run build

# ── runtime base for the two Node services ─────────────────────────────────
# auth and bbs differ only in port, env, entrypoint and the /out directory they copy.
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
USER node

# ── auth ────────────────────────────────────────────────────────────────────
FROM runtime AS auth
ENV PORT=3001 MIGRATIONS_DIR=/app/drizzle AVATAR_DIR=/data/avatars
COPY --from=auth-build --chown=node:node /out/auth /app
COPY --from=auth-build --chown=node:node /out/feishu /feishu
# The `avatars` named volume inherits this directory's ownership, so it has to exist and be
# node-owned in the image; only root can create it, hence the two USER lines.
USER root
RUN apk add --no-cache tzdata ca-certificates && mkdir -p /data/avatars /data/grants && chmod 0700 /data/grants && chown -R node:node /data
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/auth/healthz || exit 1
CMD ["node", "dist/main.mjs"]

# ── bbs (API + MCP + SPA; `files` carries dist/ and drizzle/) ───────────────
FROM runtime AS bbs
ENV PORT=3003 MIGRATIONS_DIR=/app/drizzle WEB_DIR=/app/dist/client BBS_RUST_NATIVE=true
COPY --from=bbs-package --chown=node:node /out/bbs /app
COPY --chmod=0755 --from=bbs-executable /usr/local/bin/herkules-bbs /usr/local/bin/
USER root
RUN apk add --no-cache ca-certificates
USER node
EXPOSE 3003
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3003/healthz || exit 1
# ENTRYPOINT, not CMD: `docker compose run --rm bbs import /import/app.db` appends argv (main.ts dispatches).
ENTRYPOINT ["node", "dist/main.mjs"]

# Rust-only web process. The existing bbs image remains the jobs/migration image
# and compatible rollback target. Vite/Node are build-time dependencies only.
FROM alpine:3.23 AS bbs-web
RUN apk add --no-cache ca-certificates font-noto-cjk && addgroup -g 1000 bbs && adduser -D -u 1000 -G bbs bbs \
 && install -d -o bbs -g bbs /data/images
WORKDIR /app
# The worker fills IMAGE_DIR and the web process reads it: mount one volume into both.
ENV WEB_DIR=/app/dist/client BBS_RUST_LISTEN=0.0.0.0:3003 IMAGE_DIR=/data/images
COPY --chmod=0755 --from=bbs-executable /usr/local/bin/herkules-bbs /usr/local/bin/
COPY --from=bbs-build --chown=bbs:bbs /app/apps/bbs/dist/client /app/dist/client
USER bbs
EXPOSE 3003
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3003/healthz || exit 1
ENTRYPOINT ["/usr/local/bin/herkules-bbs"]

# AI gateway and portal (services/ai): one Rust process for ai-api and ai-portal.
# It applies its own migrations at start; its database is separate from the others.
FROM alpine:3.23 AS ai
RUN apk add --no-cache ca-certificates && addgroup -g 1000 ai && adduser -D -u 1000 -G ai ai
WORKDIR /app
ENV WEB_DIR=/app/dist/client AI_LISTEN=0.0.0.0:4010
COPY --chmod=0755 --from=ai-executable /usr/local/bin/herkules-ai /usr/local/bin/
COPY --from=ai-build --chown=ai:ai /app/services/ai/dist/client /app/dist/client
USER ai
EXPOSE 4010
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4010/healthz || exit 1
ENTRYPOINT ["/usr/local/bin/herkules-ai"]

# Static platform artifact consumed by herkules-infra; never run as a service.
FROM scratch AS platform
COPY --from=platform-build /app/services/web/dist /srv
COPY tools/images/caddy /caddy
CMD ["/artifact-only"]
