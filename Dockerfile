FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
COPY scripts/ ./scripts/
RUN npm install --omit=dev

COPY server/ ./server/
COPY public/ ./public/
RUN npm run extract-wasm

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000
CMD ["npm", "start"]
