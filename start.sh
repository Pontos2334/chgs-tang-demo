#!/usr/bin/env bash
# 一键启动 CHGS 中国历史地图 demo（开发模式：后端 :3000 + 前端 Vite :5173）
# 幂等：已在运行则跳过启动，直接打开浏览器。
# 日志：项目内 .logs/{backend,frontend}.log
set -euo pipefail

DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
cd "$DIR"

BACKEND_PORT=3000
FRONTEND_PORT=5173
LOG_DIR="$DIR/.logs"
mkdir -p "$LOG_DIR"

port_up() { ss -ltn 2>/dev/null | grep -q ":$1 "; }

wait_port() {
  local port="$1" i
  for ((i = 0; i < 60; i++)); do
    port_up "$port" && return 0
    sleep 0.5
  done
  echo "⚠ 端口 $port 未在 30s 内就绪，查看 $LOG_DIR 下的日志" >&2
  return 1
}

# 启动后端
if port_up "$BACKEND_PORT"; then
  echo "后端已在运行 (:$BACKEND_PORT)，跳过"
else
  nohup node "$DIR/backend/server.js" >"$LOG_DIR/backend.log" 2>&1 &
  disown
  echo $! > "$LOG_DIR/backend.pid"
fi

# 启动前端
if port_up "$FRONTEND_PORT"; then
  echo "前端已在运行 (:$FRONTEND_PORT)，跳过"
else
  echo "启动前端 (:$FRONTEND_PORT)…"
  nohup "$DIR/node_modules/.bin/vite" >"$LOG_DIR/frontend.log" 2>&1 &
  disown
  echo $! > "$LOG_DIR/frontend.pid"
fi
# 等待就绪
wait_port "$BACKEND_PORT"
wait_port "$FRONTEND_PORT"

# 打开浏览器
URL="http://127.0.0.1:${FRONTEND_PORT}/"
echo "✓ 就绪，打开 $URL"
xdg-open "$URL" >/dev/null 2>&1 || true
