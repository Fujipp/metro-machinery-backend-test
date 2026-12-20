FROM node:24-bookworm-slim

WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server/index.js ./
COPY server/src ./src
ENV NODE_ENV=production PORT=3000 BLOCK_PAGES_DB=/data/block-pages.db
EXPOSE 3000

# Mounted volumes may be owned by root. Drop privileges before starting Node.
CMD ["sh", "-ec", "mkdir -p /data && chown node:node /data && exec setpriv --reuid=node --regid=node --init-groups node index.js"]
