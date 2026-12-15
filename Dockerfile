# Builds the frontend and runs SeatHold in a Node.js container.
FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libcurl4 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY backend/src ./backend/src
COPY frontend ./frontend
COPY shared ./shared
COPY seats.json ./seats.json
RUN npm run build
ENV HOST=0.0.0.0
EXPOSE 3000
CMD ["node", "backend/src/server.js"]
