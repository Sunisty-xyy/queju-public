FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV SITE_DATA_DIR=/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server-public.mjs ./
COPY lib ./lib
COPY public ./public
COPY bot-league-ab.json.gz ./

RUN mkdir -p /data

EXPOSE 8080

CMD ["node", "server-public.mjs"]
