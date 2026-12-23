#!/usr/bin/env bash
# 星屿严选（Xingyu Select）VPS 独立隔离部署脚本
# 严格遵循 RackNerd VPS 规范：
#   - 独立用户 xingyu-mall / 路径 /opt/xingyu-mall, /var/lib/xingyu-mall, /etc/xingyu-mall, /var/backups/xingyu-mall
#   - 公网 HTTPS: TCP 8451（stunnel4 复用 /etc/file-relay/domain-tls 证书）
#   - 回环 HTTP:  127.0.0.1:18895（独立 Node.js 22 LTS 二进制，零 Docker / 零 Nginx）
#   - 内存限额:   主服务 96M/160M，TLS 前端 24M/48M
#   - 防火墙:     仅精确放行 TCP 8451，绝不清空既有规则
#   - 零破坏:     部署前后校验 file-relay 等既有服务 ActiveState 与 MainPID 不变

set -euo pipefail

APP="xingyu-mall"
APP_USER="xingyu-mall"
PUBLIC_PORT="8451"
LOOPBACK_PORT="18895"
DOMAIN="zyh625.duckdns.org"
ORIGIN="https://${DOMAIN}:${PUBLIC_PORT}"
NODE_VERSION="v22.14.0"

RELEASE_TAR="${1:-/tmp/xingyu-mall-release.tar.gz}"
CERT_SRC_DIR="/etc/file-relay/domain-tls"
OPT_DIR="/opt/${APP}"
NODE_DIR="${OPT_DIR}/node"
DATA_DIR="/var/lib/${APP}"
ETC_DIR="/etc/${APP}"
TLS_DIR="${ETC_DIR}/tls"
BACKUP_DIR="/var/backups/${APP}"

TMP_DIR="$(mktemp -d /tmp/xingyu-install.XXXXXX)"
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

if [[ "$(id -u)" -ne 0 ]]; then
  echo "ERROR: 请使用 sudo 运行本脚本" >&2
  exit 1
fi
if [[ ! -f "${RELEASE_TAR}" ]]; then
  echo "ERROR: 找不到发布包 ${RELEASE_TAR}" >&2
  exit 1
fi
if [[ ! -f "${CERT_SRC_DIR}/fullchain.pem" || ! -f "${CERT_SRC_DIR}/privkey.pem" ]]; then
  echo "ERROR: 找不到既有证书源 ${CERT_SRC_DIR}" >&2
  exit 1
fi

command -v stunnel4 >/dev/null 2>&1 || { echo "ERROR: 系统缺少 stunnel4" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "ERROR: 系统缺少 python3" >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "ERROR: 系统缺少 curl" >&2; exit 1; }

# 1. 记录既有服务状态与 MainPID（用于部署后零破坏校验）
WATCH_SERVICES=(
  "file-relay.service"
  "zaomeng-game.service"
  "game-atelier.service"
  "game-atelier-tls.service"
  "wechat-hub.service"
  "wechat-hub-tls.service"
  "dayflow.service"
  "dayflow-tls.service"
  "quota-monitor.service"
  "quota-monitor-tls.service"
  "notify-social.service"
  "notify-social-tls.service"
)
declare -A BASE_STATE BASE_PID
echo "==> [1/9] 记录既有服务基线..."
for svc in "${WATCH_SERVICES[@]}"; do
  load="$(systemctl show -p LoadState --value "${svc}" 2>/dev/null || echo 'not-found')"
  if [[ "${load}" == "loaded" ]]; then
    st="$(systemctl show -p ActiveState --value "${svc}")"
    pid="$(systemctl show -p MainPID --value "${svc}")"
    BASE_STATE["${svc}"]="${st}"
    BASE_PID["${svc}"]="${pid}"
    echo "    ${svc}: state=${st}, pid=${pid}"
  fi
done

# 2. 复核端口未被其他项目占用
echo "==> [2/9] 检查端口 ${PUBLIC_PORT} / ${LOOPBACK_PORT}..."
for port in "${PUBLIC_PORT}" "${LOOPBACK_PORT}"; do
  if ss -lntHp | awk '{print $4}' | grep -Eq "[:.]${port}$"; then
    # 如果是本服务重装则放行
    if [[ "${port}" == "${PUBLIC_PORT}" ]] && systemctl is-active --quiet "${APP}-tls.service"; then
      echo "    端口 ${port} 正由既有 ${APP}-tls.service 使用，允许平滑更新"
    elif [[ "${port}" == "${LOOPBACK_PORT}" ]] && systemctl is-active --quiet "${APP}.service"; then
      echo "    端口 ${port} 正由既有 ${APP}.service 使用，允许平滑更新"
    else
      echo "ERROR: 端口 ${port} 已被其他进程占用！" >&2
      ss -lntHp | grep -E "[:.]${port}\b" >&2 || true
      exit 1
    fi
  fi
done

# 3. 创建独立系统用户与目录
echo "==> [3/9] 创建隔离用户与目录..."
if ! id "${APP_USER}" >/dev/null 2>&1; then
  useradd --system --shell /usr/sbin/nologin --home-dir /nonexistent --no-create-home "${APP_USER}"
fi
install -d -m 0755 -o root -g root "${OPT_DIR}" "${OPT_DIR}/releases"
install -d -m 0750 -o "${APP_USER}" -g "${APP_USER}" "${DATA_DIR}" "${BACKUP_DIR}"
install -d -m 0750 -o root -g "${APP_USER}" "${ETC_DIR}" "${TLS_DIR}"

# 4. 安装独立 Node.js 22 LTS 二进制（不污染系统包，并校验 SHA256）
echo "==> [4/9] 检查/安装独立 Node.js ${NODE_VERSION}..."
if [[ ! -x "${NODE_DIR}/bin/node" ]] || [[ "$("${NODE_DIR}/bin/node" -v 2>/dev/null || echo '')" != "${NODE_VERSION}" ]]; then
  ARCH="$(uname -m)"
  if [[ "${ARCH}" != "x86_64" ]]; then
    echo "ERROR: 暂仅支持 x86_64，当前为 ${ARCH}" >&2
    exit 1
  fi
  NODE_TAR="node-${NODE_VERSION}-linux-x64.tar.xz"
  BASE_URL="https://nodejs.org/dist/${NODE_VERSION}"
  curl -fsSL "${BASE_URL}/${NODE_TAR}" -o "${TMP_DIR}/${NODE_TAR}"
  curl -fsSL "${BASE_URL}/SHASUMS256.txt" -o "${TMP_DIR}/SHASUMS256.txt"
  (cd "${TMP_DIR}" && grep " ${NODE_TAR}\$" SHASUMS256.txt | sha256sum -c -)
  rm -rf "${NODE_DIR}"
  mkdir -p "${NODE_DIR}"
  tar -xJf "${TMP_DIR}/${NODE_TAR}" -C "${NODE_DIR}" --strip-components=1
  chown -R root:root "${NODE_DIR}"
fi
echo "    Node.js 就绪: $("${NODE_DIR}/bin/node" -v)"

# 5. 在线备份旧数据库（若存在）并发布新版本代码
TS="$(date -u +%Y%m%dT%H%M%SZ)"
if [[ -f "${DATA_DIR}/mall.db" ]]; then
  echo "==> [5/9] 升级前在线一致性备份数据库..."
  su -s /bin/sh "${APP_USER}" -c "python3 -c \"import sqlite3; src=sqlite3.connect('${DATA_DIR}/mall.db'); dst=sqlite3.connect('${BACKUP_DIR}/pre-deploy-${TS}.db'); src.backup(dst); dst.close(); src.close()\""
else
  echo "==> [5/9] 首次部署，部署新版本代码..."
fi

REL_DIR="${OPT_DIR}/releases/${TS}"
mkdir -p "${REL_DIR}"
tar -xzf "${RELEASE_TAR}" -C "${REL_DIR}"
chown -R root:"${APP_USER}" "${REL_DIR}"
find "${REL_DIR}" -type d -exec chmod 0755 {} +
find "${REL_DIR}" -type f -exec chmod 0644 {} +
ln -sfn "${REL_DIR}" "${OPT_DIR}/current"

# 保留最近 5 个历史版本目录，避免占用小盘空间
ls -1dt "${OPT_DIR}/releases/"* 2>/dev/null | tail -n +6 | xargs -r rm -rf

# 写入生产环境配置文件（若已存在则保留原值）
ENV_FILE="${ETC_DIR}/server.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  cat > "${ENV_FILE}" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=${LOOPBACK_PORT}
DB_PATH=${DATA_DIR}/mall.db
SESSION_TTL_HOURS=72
COOKIE_SECURE=true
ALLOWED_ORIGIN=${ORIGIN}
MAIL_MODE=simulate
MAIL_FROM=noreply@xingyu.test
EOF
  chown root:"${APP_USER}" "${ENV_FILE}"
  chmod 0640 "${ENV_FILE}"
fi

# 6. 复制证书并安装每 15 分钟自动同步定时器
echo "==> [6/9] 配置证书同步与 stunnel4 (${PUBLIC_PORT} -> 127.0.0.1:${LOOPBACK_PORT})..."
cat > "/usr/local/bin/${APP}-cert-sync.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
SRC="${CERT_SRC_DIR}"
DST="${TLS_DIR}"
USER_GRP="${APP_USER}"
changed=0
for f in fullchain.pem privkey.pem; do
  if [[ ! -f "\${DST}/\${f}" ]] || ! cmp -s "\${SRC}/\${f}" "\${DST}/\${f}"; then
    install -m 0640 -o root -g "\${USER_GRP}" "\${SRC}/\${f}" "\${DST}/\${f}.new"
    mv -f "\${DST}/\${f}.new" "\${DST}/\${f}"
    changed=1
  fi
done
if [[ "\${changed}" -eq 1 ]] && systemctl is-active --quiet "${APP}-tls.service"; then
  systemctl restart "${APP}-tls.service"
fi
EOF
chmod 0750 "/usr/local/bin/${APP}-cert-sync.sh"
"/usr/local/bin/${APP}-cert-sync.sh"

# 配置 stunnel4（兼容 IPv4 与 IPv6 双栈）
BINDV6="$(cat /proc/sys/net/ipv6/bindv6only 2>/dev/null || echo 0)"
if [[ "${BINDV6}" == "1" ]]; then
  STUNNEL_LISTEN="
[${APP}-v4]
accept = 0.0.0.0:${PUBLIC_PORT}
connect = 127.0.0.1:${LOOPBACK_PORT}
cert = ${TLS_DIR}/fullchain.pem
key = ${TLS_DIR}/privkey.pem
options = NO_SSLv2
options = NO_SSLv3
options = NO_TLSv1
options = NO_TLSv1.1

[${APP}-v6]
accept = [::]:${PUBLIC_PORT}
connect = 127.0.0.1:${LOOPBACK_PORT}
cert = ${TLS_DIR}/fullchain.pem
key = ${TLS_DIR}/privkey.pem
options = NO_SSLv2
options = NO_SSLv3
options = NO_TLSv1
options = NO_TLSv1.1
"
else
  STUNNEL_LISTEN="
[${APP}]
accept = :::${PUBLIC_PORT}
connect = 127.0.0.1:${LOOPBACK_PORT}
cert = ${TLS_DIR}/fullchain.pem
key = ${TLS_DIR}/privkey.pem
options = NO_SSLv2
options = NO_SSLv3
options = NO_TLSv1
options = NO_TLSv1.1
"
fi

cat > "${ETC_DIR}/stunnel.conf" <<EOF
foreground = yes
syslog = no
pid =
setuid = ${APP_USER}
setgid = ${APP_USER}
${STUNNEL_LISTEN}
EOF
chown root:"${APP_USER}" "${ETC_DIR}/stunnel.conf"
chmod 0640 "${ETC_DIR}/stunnel.conf"

# 7. 配置独立防火墙放行脚本（精确放行 TCP 8451，绝不 flush）
echo "==> [7/9] 配置独立防火墙放行 TCP ${PUBLIC_PORT}..."
cat > "/usr/local/bin/${APP}-firewall.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
PORT="${PUBLIC_PORT}"
# 若使用 iptables/ip6tables，仅在规则不存在时插入
if command -v iptables >/dev/null 2>&1; then
  iptables -C INPUT -p tcp --dport "\${PORT}" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null || \
    iptables -I INPUT -p tcp --dport "\${PORT}" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null || \
    iptables -C INPUT -p tcp --dport "\${PORT}" -j ACCEPT 2>/dev/null || \
    iptables -I INPUT -p tcp --dport "\${PORT}" -j ACCEPT
fi
if command -v ip6tables >/dev/null 2>&1; then
  ip6tables -C INPUT -p tcp --dport "\${PORT}" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null || \
    ip6tables -I INPUT -p tcp --dport "\${PORT}" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null || \
    ip6tables -C INPUT -p tcp --dport "\${PORT}" -j ACCEPT 2>/dev/null || \
    ip6tables -I INPUT -p tcp --dport "\${PORT}" -j ACCEPT
fi
# 若使用 nftables inet filter input 链，也幂等放行
if command -v nft >/dev/null 2>&1 && nft list chain inet filter input >/dev/null 2>&1; then
  nft list chain inet filter input | grep -q "tcp dport ${PUBLIC_PORT} accept" || \
    nft insert rule inet filter input tcp dport ${PUBLIC_PORT} accept comment "xingyu-mall-8451"
fi
EOF
chmod 0750 "/usr/local/bin/${APP}-firewall.sh"

# 配置每日在线备份脚本（以 xingyu-mall 用户执行）
cat > "/usr/local/bin/${APP}-backup.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
DB="${DATA_DIR}/mall.db"
BDIR="${BACKUP_DIR}"
if [[ ! -f "\${DB}" ]]; then exit 0; fi
TS="\$(date -u +%Y%m%dT%H%M%SZ)"
OUT="\${BDIR}/mall-\${TS}.db"
python3 -c "import sqlite3; s=sqlite3.connect('\${DB}'); d=sqlite3.connect('\${OUT}'); s.backup(d); d.close(); s.close()"
chmod 0640 "\${OUT}"
ls -1dt "\${BDIR}"/mall-*.db 2>/dev/null | tail -n +15 | xargs -r rm -f
EOF
chmod 0755 "/usr/local/bin/${APP}-backup.sh"

# 8. 安装 systemd 单元（严格限制内存，TLS 对主服务使用 Wants=）
echo "==> [8/9] 安装并启动 systemd 服务与定时器..."
cat > "/etc/systemd/system/${APP}.service" <<EOF
[Unit]
Description=Xingyu Select E-Commerce Backend (Node.js)
After=network.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${OPT_DIR}/current
EnvironmentFile=${ETC_DIR}/server.env
ExecStart=${NODE_DIR}/bin/node ${OPT_DIR}/current/server.js
Restart=on-failure
RestartSec=3
MemoryHigh=96M
MemoryMax=160M
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${DATA_DIR}

[Install]
WantedBy=multi-user.target
EOF

STUNNEL_BIN="$(command -v stunnel4)"
cat > "/etc/systemd/system/${APP}-tls.service" <<EOF
[Unit]
Description=Xingyu Select stunnel4 TLS Frontend (:${PUBLIC_PORT})
After=network.target ${APP}.service
Wants=${APP}.service

[Service]
Type=simple
ExecStart=${STUNNEL_BIN} ${ETC_DIR}/stunnel.conf
Restart=on-failure
RestartSec=3
MemoryHigh=24M
MemoryMax=48M
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

cat > "/etc/systemd/system/${APP}-firewall.service" <<EOF
[Unit]
Description=Xingyu Select Firewall Rule (TCP ${PUBLIC_PORT})
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/${APP}-firewall.sh
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF

cat > "/etc/systemd/system/${APP}-cert.service" <<EOF
[Unit]
Description=Sync shared TLS cert for Xingyu Select

[Service]
Type=oneshot
ExecStart=/usr/local/bin/${APP}-cert-sync.sh
MemoryHigh=32M
MemoryMax=64M
EOF

cat > "/etc/systemd/system/${APP}-cert.timer" <<EOF
[Unit]
Description=Check shared TLS cert every 15m for Xingyu Select

[Timer]
OnBootSec=2min
OnUnitActiveSec=15min
Persistent=true

[Install]
WantedBy=timers.target
EOF

cat > "/etc/systemd/system/${APP}-backup.service" <<EOF
[Unit]
Description=Daily SQLite online backup for Xingyu Select

[Service]
Type=oneshot
User=${APP_USER}
Group=${APP_USER}
ExecStart=/usr/local/bin/${APP}-backup.sh
MemoryHigh=32M
MemoryMax=64M
EOF

cat > "/etc/systemd/system/${APP}-backup.timer" <<EOF
[Unit]
Description=Daily backup timer for Xingyu Select

[Timer]
OnCalendar=*-*-* 05:00:00 UTC
RandomizedDelaySec=10min
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now "${APP}-firewall.service"
systemctl enable "${APP}.service" "${APP}-tls.service" "${APP}-cert.timer" "${APP}-backup.timer"
systemctl restart "${APP}.service"
sleep 1.5
systemctl restart "${APP}-tls.service"
systemctl start "${APP}-cert.timer" "${APP}-backup.timer"
sleep 1

# 9. 健康检查与既有服务零破坏复核
echo "==> [9/9] 执行健康检查与既有服务 PID 复核..."
curl -fsS "http://127.0.0.1:${LOOPBACK_PORT}/api/health"
echo ""
curl -fsS --resolve "${DOMAIN}:${PUBLIC_PORT}:127.0.0.1" "https://${DOMAIN}:${PUBLIC_PORT}/api/health"
echo ""
if curl -6 -fsS --resolve "${DOMAIN}:${PUBLIC_PORT}:[::1]" "https://${DOMAIN}:${PUBLIC_PORT}/api/health" >/dev/null 2>&1; then
  echo "    IPv6 TLS 回环检查: OK"
fi

DRIFT=0
for svc in "${!BASE_STATE[@]}"; do
  st="$(systemctl show -p ActiveState --value "${svc}")"
  pid="$(systemctl show -p MainPID --value "${svc}")"
  if [[ "${st}" != "${BASE_STATE[${svc}]}" || "${pid}" != "${BASE_PID[${svc}]}" ]]; then
    echo "WARNING: 既有服务 ${svc} 发生变化！基线=(${BASE_STATE[${svc}]}, ${BASE_PID[${svc}]}) 当前=(${st}, ${pid})" >&2
    DRIFT=1
  else
    echo "    OK 未受影响: ${svc} (state=${st}, pid=${pid})"
  fi
done

echo ""
echo "===== DEPLOY SUMMARY ====="
echo "URL:      ${ORIGIN}/"
echo "PAY_URL:  ${ORIGIN}/pay.html"
echo "ADMIN:    ${ORIGIN}/admin.html"
echo "NODE:     $("${NODE_DIR}/bin/node" -v)"
echo "MEM:      $(free -h | awk '/Mem:/ {print "used="$3", avail="$7}')"
echo "DISK:     $(df -h / | awk 'NR==2 {print "used="$3", avail="$4", pct="$5}')"
echo "DRIFT:    ${DRIFT}"
exit "${DRIFT}"
