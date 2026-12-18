FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
RUN mkdir data && chown node:node data
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
