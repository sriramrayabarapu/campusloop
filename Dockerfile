FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV DATA_DIR=/tmp/campusloop
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node app/ ./app/
COPY --chown=node:node dist/style.css dist/match.js ./dist/
USER node
EXPOSE 8080
CMD ["node","app/server.mjs"]
