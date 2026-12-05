# The image every run starts from once RUNNER_IMAGE names it: Python 3.13, Node.js 22 and Bash,
# with a few common packages. Build it once per application (see README.md):
#
#   npx gigadrive@latest microvms images create code-runner --dockerfile image/Dockerfile --wait
#
# The platform builds this file without a build context, so it cannot COPY local files.
FROM python:3.13-slim-bookworm

# Node.js 22 and npm, copied from the official image (same Debian release).
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=node:22-bookworm-slim /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

# Command-line tools for Bash snippets.
RUN apt-get update \
 && apt-get install -y --no-install-recommends bc curl jq procps \
 && rm -rf /var/lib/apt/lists/*

# Python packages.
RUN pip install --no-cache-dir numpy pandas

# Node.js packages, resolvable from snippets in /workspace by both import and require.
WORKDIR /workspace
RUN npm install --no-save --no-package-lock lodash date-fns zod \
 && npm cache clean --force
