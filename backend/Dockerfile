FROM node:25-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server.js ./
RUN chown -R node:node /app
ENV NODE_ENV=production
EXPOSE 10000
USER node
CMD ["npm","start"]
