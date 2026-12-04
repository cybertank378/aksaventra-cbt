# syntax=docker/dockerfile:1.7

ARG NODE_VERSION=22-bookworm-slim
ARG DATABASE_PROVIDER=mariadb

# ==============================================================================
# Stage 1: Base runtime image (Debian Bookworm slim for glibc argon2/sharp/Prisma)
# ==============================================================================
FROM node:${NODE_VERSION} AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

# ==============================================================================
# Stage 2: Full dependencies (used by builder and db-init migrator)
# ==============================================================================
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# ==============================================================================
# Stage 3: Database schema initializer / migrator (one-shot Prisma CLI)
# ==============================================================================
FROM deps AS migrator
ARG DATABASE_PROVIDER=mariadb
ENV DATABASE_PROVIDER=${DATABASE_PROVIDER}

COPY prisma ./prisma
COPY prisma.config.ts ./prisma.config.ts
COPY scripts/switch-db-mode.mjs ./scripts/switch-db-mode.mjs

RUN if [ "$DATABASE_PROVIDER" = "postgresql" ]; then \
      BUILD_DB_URL="postgresql://placeholder:placeholder@127.0.0.1:5432/aksaventra_cbt?schema=public"; \
    else \
      BUILD_DB_URL="mysql://placeholder:placeholder@127.0.0.1:3306/aksaventra_cbt"; \
    fi \
  && DATABASE_URL="$BUILD_DB_URL" \
     node ./scripts/switch-db-mode.mjs "${DATABASE_PROVIDER}"

CMD ["npx", "prisma", "db", "push"]

# ==============================================================================
# Stage 4: Production Next.js standalone builder
# ==============================================================================
FROM deps AS builder
ARG DATABASE_PROVIDER=mariadb
ARG NEXT_PUBLIC_APP_URL=http://localhost:3000
ARG NEXT_PUBLIC_MOODLE_URL=http://localhost:8080

ENV NODE_ENV=production
ENV CI=true
ENV DATABASE_PROVIDER=${DATABASE_PROVIDER}
ENV NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL}
ENV NEXT_PUBLIC_MOODLE_URL=${NEXT_PUBLIC_MOODLE_URL}

COPY . .

# Build-time placeholders satisfy Zod/Prisma validation without baking real secrets into layers.
RUN if [ "$DATABASE_PROVIDER" = "postgresql" ]; then \
      BUILD_DB_URL="postgresql://build_placeholder:build_placeholder@127.0.0.1:5432/aksaventra_cbt?schema=public"; \
    else \
      BUILD_DB_URL="mysql://build_placeholder:build_placeholder@127.0.0.1:3306/aksaventra_cbt"; \
    fi \
  && DATABASE_URL="$BUILD_DB_URL" \
     CBT_JWT_SECRET="build_only_placeholder_secret_minimum_32_characters_long" \
     node ./scripts/switch-db-mode.mjs "${DATABASE_PROVIDER}" \
  && DATABASE_URL="$BUILD_DB_URL" \
     CBT_JWT_SECRET="build_only_placeholder_secret_minimum_32_characters_long" \
     npm run build

# ==============================================================================
# Stage 5: Minimal non-root production runner
# ==============================================================================
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs

# Copy Next.js standalone bundle and static assets
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Ensure Prisma client and Argon2 native prebuilds are present
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/argon2/prebuilds ./node_modules/argon2/prebuilds

# Ensure runtime upload directory exists and is writable by non-root user
RUN mkdir -p /app/public/uploads/questions \
  && chown -R nextjs:nodejs /app/public/uploads

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
