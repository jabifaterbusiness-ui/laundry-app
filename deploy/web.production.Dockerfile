FROM node:20-alpine AS build

WORKDIR /app

# The offline authorization verifier is public material, embedded at web build time.
ARG VITE_OFFLINE_GRANT_PUBLIC_KEY
ENV VITE_OFFLINE_GRANT_PUBLIC_KEY=${VITE_OFFLINE_GRANT_PUBLIC_KEY}

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/web/package.json apps/web/package.json

RUN npm ci

COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

RUN npm run build:shared
RUN npm run build --workspace=apps/web

FROM nginx:1.27-alpine AS production

COPY deploy/nginx/production.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
