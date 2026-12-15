FROM node:lts-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm install -g npm@latest && npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY web ./web
COPY seed ./seed
RUN mkdir -p /data && chown -R node:node /data
USER node
ENV DATA_DIR=/data HOST=0.0.0.0 PORT=3000
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3000/api/status >/dev/null || exit 1
CMD ["node", "--no-warnings", "src/server.js"]
