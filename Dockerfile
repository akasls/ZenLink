# syntax=docker/dockerfile:1
# ==========================================
# 阶段 1: 构建前端和后端 (Build Stage)
# 使用宿主机原生 CPU 架构进行编译 (零 QEMU 开销，秒级极速构建)
# ==========================================
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder

WORKDIR /app

# 复制依赖定义
COPY package.json package-lock.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/

# 安装所有依赖（启用 BuildKit 缓存加速重复构建）
RUN --mount=type=cache,id=zenlink-npm,target=/root/.npm,sharing=locked npm ci

# 复制源码
COPY client/ ./client/
COPY server/ ./server/

# 编译前端和后端
RUN npm run build

# ==========================================
# 阶段 2: 原生架构安装后端生产依赖 (server 全量纯 JS/WASM 依赖，零 QEMU 模拟开销，彻底根治 arm64 SIGILL 132)
# ==========================================
FROM --platform=$BUILDPLATFORM node:22-alpine AS prod-deps

WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN --mount=type=cache,id=zenlink-npm,target=/root/.npm,sharing=locked npm ci --omit=dev --workspace=server --ignore-scripts && \
    mkdir -p /app/server/node_modules

# ==========================================
# 阶段 3: 生产运行环境 (Production Runner)
# ==========================================
FROM node:22-alpine AS runner

WORKDIR /app

# 安装 su-exec（降权运行）与按需内置 yt-dlp（支持 YouTube Music Cookie 原版音频解析，零常驻进程；可通过 --build-arg INSTALL_YTDLP=false 关闭）
ARG INSTALL_YTDLP=true
RUN apk add --no-cache su-exec && \
    if [ "$INSTALL_YTDLP" = "true" ]; then apk add --no-cache yt-dlp; fi

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

# 复制后端生产依赖与 package.json（零原生二进制，跨 amd64 / arm64 通用）
COPY package.json ./
COPY server/package.json ./server/
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/server/node_modules ./server/node_modules

# 复制编译产物和数据库 Schema
COPY --from=builder /app/client/dist ./client/dist
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/src/db/schema.sql ./server/dist/db/schema.sql

# 创建数据存储、图标缓存与上传目录并赋予 node 用户权限
RUN mkdir -p /app/server/data /app/server/data/favicons /app/server/data/favicons_private /app/server/data/uploads /app/server/data/imgbed /app/server/data/clipboard /app/server/data/backups /app/server/data/wallpapers && \
    chmod 700 /app/server/data/favicons_private /app/server/data/backups && \
    chown -R node:node /app

# 复制 entrypoint 启动脚本，规范化 LF 换行符并赋权（防止 Windows CRLF 导致容器内 exec 报 not found）
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN sed -i 's/\r$//' /app/docker-entrypoint.sh && chmod +x /app/docker-entrypoint.sh

# 声明持久化数据卷
VOLUME ["/app/server/data"]

# 暴露统一应用端口
EXPOSE 3000

# 容器健康检查（使用 Node 22 原生 fetch 直连轻量无泄露探活端点 /api/health）
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# 通过 entrypoint 自动修复挂载权限并降权至 node 用户启动
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "server/dist/index.js"]
