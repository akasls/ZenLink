#!/bin/sh
set -e

DATA_DIR="${ZENLINK_DATA_DIR:-/app/server/data}"

mkdir -p \
    "$DATA_DIR/favicons" \
    "$DATA_DIR/favicons_private" \
    "$DATA_DIR/uploads" \
    "$DATA_DIR/imgbed" \
    "$DATA_DIR/clipboard" \
    "$DATA_DIR/backups" \
    "$DATA_DIR/wallpapers"

chmod 700 "$DATA_DIR/favicons_private" "$DATA_DIR/backups" 2>/dev/null || true

# 自动清理旧版本可能遗留在数据卷中的明文初始密码文件，防止挂载目录不当导致泄露
rm -f "$DATA_DIR/.initial_admin_password"

if [ "$(id -u)" = '0' ]; then
    chown -R node:node "$DATA_DIR"
    # 收紧数据库与密钥文件权限为仅属主可读写（0600）
    [ -f "$DATA_DIR/zenlink.db" ] && chmod 600 "$DATA_DIR/zenlink.db"
    [ -f "$DATA_DIR/.jwt_secret" ] && chmod 600 "$DATA_DIR/.jwt_secret"
    [ -f "$DATA_DIR/.enc_key" ] && chmod 600 "$DATA_DIR/.enc_key"
    exec su-exec node "$@"
fi

exec "$@"
