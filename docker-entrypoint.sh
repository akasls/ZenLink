#!/bin/sh
set -e

mkdir -p /app/server/data/favicons /app/server/data/favicons_private /app/server/data/uploads /app/server/data/imgbed /app/server/data/clipboard /app/server/data/backups /app/server/data/wallpapers
chmod 700 /app/server/data/favicons_private /app/server/data/backups 2>/dev/null || true

# 自动清理旧版本可能遗留在数据卷中的明文初始密码文件，防止挂载目录不当导致泄露
rm -f /app/server/data/.initial_admin_password

if [ "$(id -u)" = '0' ]; then
    chown -R node:node /app/server/data
    # 收紧数据库与 JWT 密钥权限为仅属主可读写（0600）
    [ -f /app/server/data/zenlink.db ] && chmod 600 /app/server/data/zenlink.db
    [ -f /app/server/data/.jwt_secret ] && chmod 600 /app/server/data/.jwt_secret
    [ -f /app/server/data/.enc_key ] && chmod 600 /app/server/data/.enc_key
    exec su-exec node "$@"
fi

exec "$@"
