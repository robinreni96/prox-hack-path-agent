FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY tsconfig.json skills.json skill-topics.json ./
COPY src ./src
COPY views ./views
COPY public ./public

RUN mkdir -p /app/data && chown -R node:node /app
USER node

ENV HOST=0.0.0.0
ENV PORT=3000
ENV PROFILE_DB=/app/data/profiles.sqlite

EXPOSE 3000

CMD ["node", "--env-file-if-exists=.env", "src/server.ts"]
