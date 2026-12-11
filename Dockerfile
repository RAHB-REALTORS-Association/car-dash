FROM node:24-alpine

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
    && mkdir /app/data \
    && touch /app/data/.volume \
    && chown -R node:node /app/data
COPY server.mjs cli.mjs ./
COPY lib ./lib
COPY public ./public

ENV HOST=0.0.0.0 PORT=8080 DATABASE_PATH=/app/data/car-dash.sqlite
EXPOSE 8080
USER node

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

CMD ["node", "server.mjs"]
