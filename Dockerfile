# Stage 1: Build React SPA
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Build Rust Control Plane (with embedded frontend/dist) & Rust VM Agent
FROM rust:1-bookworm AS rust-builder
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends musl-tools && rm -rf /var/lib/apt/lists/*

COPY agent/ ./agent/
RUN cd agent && \
    ARCH="$(uname -m)" && \
    MUSL_TARGET="${ARCH}-unknown-linux-musl" && \
    mkdir -p /app/agent/dist && \
    if rustup target add "$MUSL_TARGET" && cargo build --release --target "$MUSL_TARGET" --features tls; then \
        cp "target/${MUSL_TARGET}/release/hyperview-agent" "/app/agent/dist/hyperview-agent-linux-${ARCH}"; \
    else \
        cargo build --release --features tls && \
        cp "target/release/hyperview-agent" "/app/agent/dist/hyperview-agent-linux-${ARCH}"; \
    fi

COPY --from=frontend-builder /app/frontend/dist ./frontend/dist
COPY server/ ./server/
RUN cd server && cargo build --release

# Stage 3: Minimal Runtime Image
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl tzdata && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY --from=rust-builder /app/server/target/release/hyperview-server /usr/local/bin/hyperview-server
COPY --from=rust-builder /app/agent/Cargo.toml /app/agent/Cargo.toml
COPY --from=rust-builder /app/agent/README.md /app/agent/README.md
COPY --from=rust-builder /app/agent/src /app/agent/src
COPY --from=rust-builder /app/agent/dist /app/agent/dist
COPY scripts /app/scripts

RUN mkdir -p /app/data

ENV HYPERVIEW_ROOT=/app
ENV DB_PATH=/app/data/hyperview.db
ENV HOST=0.0.0.0
ENV PORT=8000
ENV TZ=Asia/Jakarta

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD curl -fsS http://127.0.0.1:${PORT}/api/health || exit 1
CMD ["/usr/local/bin/hyperview-server"]
