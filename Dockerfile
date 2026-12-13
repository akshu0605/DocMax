FROM node:22-bookworm-slim
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_GOOGLE_API_KEY=
ARG VITE_GOOGLE_CLIENT_ID=
ARG VITE_GOOGLE_APP_ID=
ENV VITE_GOOGLE_API_KEY=$VITE_GOOGLE_API_KEY
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
ENV VITE_GOOGLE_APP_ID=$VITE_GOOGLE_APP_ID
RUN npm run db:generate && npm run build
RUN mkdir -p /var/lib/docmax/uploads && chown -R node:node /app /var/lib/docmax

ENV NODE_ENV=production
EXPOSE 4000
USER node
CMD ["npm", "start"]
