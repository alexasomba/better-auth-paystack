FROM node:22.23.5-bookworm-slim

WORKDIR /app
RUN corepack enable && chown node:node /app
COPY --chown=node:node . .
USER node

RUN --mount=type=cache,id=better-auth-demo-pnpm,target=/home/node/.local/share/pnpm/store,uid=1000,gid=1000 \
    CI=true pnpm --filter better-auth-paystack --filter '{examples/tanstack}...' install --frozen-lockfile --store-dir /home/node/.local/share/pnpm/store \
    && pnpm exec vp pack

# The local Cloudflare runtime uses the operating system's trust store.
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
USER node

WORKDIR /app/examples/tanstack
EXPOSE 3000
CMD ["pnpm", "run", "dev", "--host", "0.0.0.0", "--strictPort"]
