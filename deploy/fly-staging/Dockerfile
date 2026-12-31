FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends gosu util-linux \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src/ ./src/
COPY --chmod=755 deploy/fly-staging/entrypoint.sh /usr/local/bin/mob-workspace

ENTRYPOINT ["/usr/local/bin/mob-workspace"]
