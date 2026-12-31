# Release image for keasy-server. Build context: `server/`.

FROM rust:1-bookworm AS builder

# Dep cache: build the manifests with a dummy main, then swap in the real source.
WORKDIR /src/server
COPY rust-toolchain.toml ./
RUN rustup toolchain install
# The workspace names xtask, so its manifest is part of the manifests.
COPY Cargo.toml Cargo.lock ./
COPY xtask ./xtask
RUN mkdir src && echo 'fn main() {}' > src/main.rs && cargo build --release && rm -rf src
COPY build.rs ./
COPY migrations ./migrations
COPY src ./src
# The release `/v1/version` answers (`routes/version.rs`); `images.yml` passes the tag.
ARG KEASY_VERSION=dev
ENV KEASY_VERSION=$KEASY_VERSION
RUN touch src/main.rs && cargo build --release

# ── runtime ───────────────────────────────────────────────────────────────
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -r -s /bin/false keasy
USER keasy

COPY --from=builder /src/server/target/release/keasy-server /usr/local/bin/keasy-server

EXPOSE 8080

# `keasy-server` serves; `keasy-server migrate` applies the migrations it was built with and exits.
ENTRYPOINT ["/usr/local/bin/keasy-server"]
