FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN npm install -g pnpm@9.9.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts

FROM deps AS build
COPY tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
COPY reports ./reports
RUN pnpm build

FROM deps AS production
RUN pnpm prune --prod --ignore-scripts

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY --from=production /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY packages ./packages
COPY apps/server ./apps/server
RUN mkdir data && chown node:node data
USER node
EXPOSE 3000
CMD ["node", "apps/server/main.ts"]
