# Build stage
FROM amazoncorretto:21 AS builder
WORKDIR /app

# Copy maven executable and pom
COPY .mvn/ .mvn
COPY mvnw pom.xml ./
RUN chmod +x mvnw
RUN yum install -y tar gzip && yum clean all

# Resolve dependencies
RUN ./mvnw dependency:go-offline

# Copy source and build
COPY src ./src
RUN ./mvnw clean package -DskipTests

# Stage Node 22 binaries explicitly so pipeline runners get a deterministic Node LTS version regardless of base Alpine repos.
# Avoids shipping older distro Node builds that lack native TypeScript stripping needed by frontend tests.
FROM node:22-alpine AS node-runtime

# Run stage
FROM amazoncorretto:21-alpine
WORKDIR /app

# Install git, OpenSSH client, CA certificates, docker-cli, Buildx, and C++ runtime compatibility libs for Node 22 and multi-arch builds.
# Keeps the runtime image self-sufficient for private clones, BuildKit image builds, and Next.js/Tailwind tooling.
RUN apk add --no-cache git openssh-client ca-certificates docker-cli docker-cli-buildx libstdc++ libgcc libc6-compat

# Copy Node.js 22 runtime and install pnpm globally so pipeline stages can run npm, pnpm, and Node commands directly.
# Lets Java and Node stages execute inside conduit-backend without requiring an external agent container.
COPY --from=node-runtime /usr/local/bin/ /usr/local/bin/
COPY --from=node-runtime /usr/local/lib/node_modules/ /usr/local/lib/node_modules/
RUN npm install -g pnpm@10.32.1 && npm cache clean --force

# Run the backend as a dedicated non-root user and prepare a writable home and persistent data directory.
# Aligns filesystem permissions with the mounted volume so pnpm caches and stores succeed under the conduit user.
RUN addgroup -S conduit && adduser -S conduit -G conduit \
    && mkdir -p /home/conduit/.conduit/.cache /home/conduit/.conduit/.local/share \
    && chown -R conduit:conduit /app /home/conduit

COPY --from=builder --chown=conduit:conduit /app/target/*.jar app.jar

ENV CONDUIT_DATA_DIR=/home/conduit/.conduit
# Redirect XDG cache and data directories into the persistent conduit volume so pnpm stores survive container recreations.
# Prevents repeated package downloads and avoids permission errors on ephemeral container paths.
ENV XDG_CACHE_HOME=/home/conduit/.conduit/.cache
ENV XDG_DATA_HOME=/home/conduit/.conduit/.local/share

USER conduit

EXPOSE 8080

ENTRYPOINT ["java", "-jar", "app.jar"]
