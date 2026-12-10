FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/shared/package.json packages/shared/
RUN npm ci
COPY . .

FROM dependencies AS web
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @doclens/web
ENV NODE_ENV=production
USER node
CMD ["npm", "run", "start", "-w", "@doclens/web"]

FROM dependencies AS services
ENV NODE_ENV=production
USER node
CMD ["npm", "run", "start", "-w", "@doclens/api"]
