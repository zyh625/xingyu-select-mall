FROM node:22-alpine
WORKDIR /app

COPY package.json server.js ./
COPY src ./src
COPY public ./public
COPY database ./database

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DB_PATH=/app/data/mall.db \
    MAIL_MODE=simulate

VOLUME ["/app/data"]
EXPOSE 3000

CMD ["node", "server.js"]
