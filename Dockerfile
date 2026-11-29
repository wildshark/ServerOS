# Stage 1: Build React + Vite Desktop OS frontend
FROM node:22-alpine AS frontend
WORKDIR /app/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Stage 2: Build Go backend with embedded frontend
FROM golang:alpine AS backend
WORKDIR /app
ENV GOTOOLCHAIN=auto
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY --from=frontend /app/internal/ui/dist ./internal/ui/dist
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/serveros ./cmd/serveros

# Stage 3: Minimal non-root runtime
FROM alpine:3.21
RUN apk add --no-cache ca-certificates wget \
    && addgroup -S serveros && adduser -S -G serveros serveros \
    && mkdir -p /data && chown -R serveros:serveros /data

COPY --from=backend /out/serveros /usr/local/bin/serveros

USER serveros
WORKDIR /data
ENV SERVEROS_ADDR=0.0.0.0:8443 \
    SERVEROS_DATA_DIR=/data \
    SERVEROS_ENABLE_DEMO=true

EXPOSE 8443

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8443/api/health >/dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/serveros"]
