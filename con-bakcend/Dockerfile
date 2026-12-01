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

# Run stage
FROM amazoncorretto:21-alpine
WORKDIR /app

# Run the backend as a dedicated non-root user and prepare a persistent data directory.
# Reduces container privilege surface and aligns permissions with the mounted Docker volume.
RUN addgroup -S conduit && adduser -S conduit -G conduit \
    && mkdir -p /home/conduit/.conduit \
    && chown -R conduit:conduit /app /home/conduit/.conduit

COPY --from=builder --chown=conduit:conduit /app/target/*.jar app.jar

ENV CONDUIT_DATA_DIR=/home/conduit/.conduit

USER conduit

EXPOSE 8080

ENTRYPOINT ["java", "-jar", "app.jar"]
