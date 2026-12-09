# AgroWX edge service + web console. No build step, no npm dependencies.
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY js ./js
COPY css ./css
COPY fonts ./fonts
COPY vendor ./vendor
COPY icons ./icons
COPY assets ./assets
COPY server ./server
COPY index.html sw.js manifest.webmanifest ./
ENV HOST=0.0.0.0 PORT=8787 DATA_DIR=/data
VOLUME /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=4s --retries=3 CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
CMD ["node", "server/edge.mjs"]
