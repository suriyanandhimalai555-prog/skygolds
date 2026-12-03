# ==========================================
# Stage 1: Build Node.js application
# ==========================================
FROM node:22-bookworm-slim AS build

WORKDIR /app

# Native build tools required by Node.js packages
# such as argon2 and sharp.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        python3 \
        make \
        g++ \
    && rm -rf /var/lib/apt/lists/*

# Copy dependency manifests
COPY package*.json ./

# Install all dependencies for building
RUN npm ci --no-audit --no-fund

# Copy application source
COPY . .

# Build TypeScript application
RUN npm run build

# Remove development dependencies.
# Production dependencies, including dotenv, remain installed.
RUN npm prune --omit=dev --no-audit --no-fund


# ==========================================
# Stage 2: Production runtime
# ==========================================
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production

WORKDIR /app

# Runtime library required by native Node.js modules.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libstdc++6 \
    && rm -rf /var/lib/apt/lists/*

# Copy production package metadata
COPY --from=build --chown=node:node /app/package.json ./package.json

# Copy production dependencies
COPY --from=build --chown=node:node /app/node_modules ./node_modules

# Copy compiled application
COPY --from=build --chown=node:node /app/dist ./dist

# Backend application port
EXPOSE 3001

# Run as non-root user
USER node

# Start the backend
CMD ["node", "dist/index.js"]
