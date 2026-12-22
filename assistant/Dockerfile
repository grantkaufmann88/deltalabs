FROM node:24.14-bookworm-slim
ENV NODE_ENV=production PORT=4874 DATA_DIR=/data
WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4874
VOLUME ["/data"]
CMD ["node", "src/server.mjs"]
