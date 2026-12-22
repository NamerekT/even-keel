FROM --platform=$BUILDPLATFORM node:26-bookworm AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN mkdir /package && npm pack --pack-destination /package

FROM node:26-bookworm-slim
# The lib* packages and the fonts are for the `browser` package's Chromium: a container cannot add them later. The engine
# itself is downloaded into the volume when a project turns the package on (docs/browser.md, "Docker").
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git openssh-client procps tini \
        fonts-liberation fonts-noto-color-emoji libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libcairo2 \
        libcups2 libdbus-1-3 libdrm2 libfontconfig1 libgbm1 libglib2.0-0 libnspr4 libnss3 libpango-1.0-0 libx11-6 \
        libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 \
    && rm -rf /var/lib/apt/lists/* \
    && touch /etc/even-keel-container
RUN --mount=type=bind,from=build,source=/package,target=/package \
    npm install --global /package/even-keel-*.tgz --no-audit --no-fund && npm cache clean --force

ENV EVEN_KEEL_HOST=0.0.0.0
EXPOSE 4747 4749
USER node
WORKDIR /home/node
RUN even-keel --help > /dev/null
ENTRYPOINT ["tini", "--"]
CMD ["even-keel"]
