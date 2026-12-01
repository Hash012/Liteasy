ARG NODE_IMAGE=node:22-alpine@sha256:968df39aedcea65eeb078fb336ed7191baf48f972b4479711397108be0966920
FROM ${NODE_IMAGE}

ENV NODE_ENV=production
WORKDIR /app

COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node apps/web/package.json ./apps/web/package.json
COPY --chown=node:node packages/contracts/package.json ./packages/contracts/package.json
COPY --chown=node:node services/api/package.json ./services/api/package.json
RUN apk add --no-cache --virtual .native-build-deps python3 make g++ \
    && npm_config_build_from_source=true npm ci --omit=dev --workspace=@intuecho/api --workspace=@intuecho/contracts \
    && npm cache clean --force \
    && apk del .native-build-deps

COPY --chown=node:node packages/contracts/src ./packages/contracts/src
COPY --chown=node:node services/api/migrations ./services/api/migrations
COPY --chown=node:node services/api/scripts ./services/api/scripts
COPY --chown=node:node services/api/src ./services/api/src

USER node
EXPOSE 4040
CMD ["npm", "start", "--workspace=@intuecho/api"]
