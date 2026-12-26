FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV PORT=3000 DB_PATH=/tmp/twiggy.db
USER node
EXPOSE 3000
CMD ["npm", "start"]
