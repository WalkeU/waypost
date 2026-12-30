FROM node:24-alpine
LABEL org.opencontainers.image.title="Waypost" \
      org.opencontainers.image.description="Self-hosted link pages with an admin UI and an MCP endpoint." \
      org.opencontainers.image.source="https://github.com/WalkeU/waypost" \
      org.opencontainers.image.licenses="MIT"

# Waypost has no runtime dependencies, so there is nothing to install or build.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
    && mkdir -p /app/data && chown node:node /app/data
WORKDIR /app
COPY package.json LICENSE ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production DATA_DIR=/app/data PORT=3000
USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/index.ts"]
