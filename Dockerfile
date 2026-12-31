ARG BUN_VERSION=1.2.19
FROM oven/bun:${BUN_VERSION}-slim AS base

LABEL launch_runtime="Bun"

WORKDIR /app
ENV NODE_ENV=production

FROM base AS build
RUN apt-get update -qq && \
    apt-get install --no-install-recommends -y build-essential node-gyp pkg-config python-is-python3

# --- backend ---
COPY --link package.json bun.lock ./
RUN bun ci --production          # = bun install --frozen-lockfile

# --- frontend ---
COPY --link frontend/package.json frontend/bun.lock ./frontend/
RUN cd frontend && bun ci

# Copy source code
COPY --link . .
# Package the unlisted download outside frontend/dist while the guide and icon sources exist.
RUN python3 extension/store/package.py --download-only
WORKDIR /app/frontend
ARG VITE_COMPANION_FIREFOX_LISTING
RUN bun run direct-build
RUN find . -mindepth 1 ! -regex '^./dist\(/.*\)?' -delete

# Final stage
FROM base

# Coolify runs its HTTP readiness check inside this image. Thumbnails need fonts.
RUN apt-get update && apt-get install --no-install-recommends -y \
  curl fonts-liberation fontconfig \
  && apt-get clean && rm -rf /var/lib/apt/lists/*

# Copy built application
COPY --from=build /app /app

# Install Playwright Chromium and its runtime dependencies for the server screenshotter
RUN bunx playwright install --with-deps chromium

# Per-container writable layer. An in-place restart of the announcing API
# must keep serving during the build rather than waiting on its own deadline.
ENV SWUBASE_COMPANION_MARKER=/tmp/swubase-companion-deadline
EXPOSE 3010
# Only the remainder of the announced countdown delays normal startup.
CMD ["sh", "-c", "bun run companion:maintenance-wait && exec bun run start"]
