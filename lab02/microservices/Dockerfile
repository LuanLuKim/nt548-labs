FROM node:22-alpine

ARG SERVICE
ENV NODE_ENV=production
WORKDIR /app
COPY --chown=node:node ${SERVICE}/server.js ./server.js
USER node
EXPOSE 3000
CMD ["node", "server.js"]