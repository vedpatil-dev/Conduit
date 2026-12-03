FROM node:22-alpine

WORKDIR /app

# Install git, OpenSSH client, CA certificates, docker-cli, and Buildx so containerized remote agents run all job types.
# Keeps the agent container lightweight while supporting private Git checkouts and multi-arch Docker stages.
RUN apk add --no-cache git openssh-client ca-certificates docker-cli docker-cli-buildx

COPY agent.mjs /app/agent.mjs

# Pre-create a writable agent workspace directory owned by the non-root node user.
# Avoids root privilege inside the worker container when checking out repositories and running shell steps.
RUN mkdir -p /home/node/.conduit-agent/workspaces \
    && chown -R node:node /app /home/node/.conduit-agent

USER node

ENTRYPOINT ["node", "/app/agent.mjs"]
