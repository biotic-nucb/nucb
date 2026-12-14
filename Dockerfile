FROM node:24-bookworm-slim AS build

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/myst/package.json packages/myst/package.json
COPY patches/ ./patches/
COPY viewers/ ./viewers/
RUN pnpm install --frozen-lockfile

COPY . .
ARG VITE_BASE_PATH=/
ARG VITE_API_URL=/api/v1
ARG VITE_NUCB_DEPLOYMENT_ENVIRONMENT=
ARG VITE_NUCB_DEPLOYMENT_VERSION=
ARG VITE_NUCB_LEGAL_OPERATOR=
ARG VITE_NUCB_LEGAL_CONTACT_EMAIL=
ARG NODE_OPTIONS=
ENV VITE_BASE_PATH=$VITE_BASE_PATH
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_NUCB_DEPLOYMENT_ENVIRONMENT=$VITE_NUCB_DEPLOYMENT_ENVIRONMENT
ENV VITE_NUCB_DEPLOYMENT_VERSION=$VITE_NUCB_DEPLOYMENT_VERSION
ENV VITE_NUCB_LEGAL_OPERATOR=$VITE_NUCB_LEGAL_OPERATOR
ENV VITE_NUCB_LEGAL_CONTACT_EMAIL=$VITE_NUCB_LEGAL_CONTACT_EMAIL
ENV NODE_OPTIONS=$NODE_OPTIONS
ENV CI=true
RUN pnpm --filter @nucb/database prisma:generate && pnpm build

FROM caddy:2.10.2 AS caddy

FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
RUN groupadd --system nucb && useradd --system --gid nucb --home-dir /app nucb

COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY --from=build --chown=nucb:nucb /app/node_modules ./node_modules
COPY --from=build --chown=nucb:nucb /app/apps/api ./apps/api
COPY --from=build --chown=nucb:nucb /app/apps/web/dist ./apps/web/dist
COPY --from=build --chown=nucb:nucb /app/packages ./packages
COPY --from=build --chown=nucb:nucb /app/viewers ./viewers
COPY --from=build --chown=nucb:nucb /app/package.json ./package.json
COPY --chown=nucb:nucb confirm_env.sh ./confirm_env.sh
COPY --chown=nucb:nucb deploy/docker-entrypoint.sh /usr/local/bin/nucb-entrypoint
COPY --chown=nucb:nucb deploy/Caddyfile /etc/caddy/Caddyfile
COPY --chown=nucb:nucb deploy/Caddyfile.root /etc/caddy/Caddyfile.root

USER nucb
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/nucb-entrypoint"]
CMD ["node", "apps/api/dist/server.js"]
