#!/usr/bin/env bash
# 在 Ubuntu 24.04 上安装或更新 Echo。用法：sudo bash deploy/install.sh voice.example.org
# 可以重复运行：口令、密钥和数据库会保留，程序文件和配置会更新。
set -Eeuo pipefail
umask 022

die(){ echo "错误：$*" >&2; exit 1; }
step(){ echo; echo "==> $*"; }
trap 'echo "第 $LINENO 行执行失败，安装没有完成。" >&2' ERR

domain=${1:-}
src=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
app=/opt/echo conf=/etc/echo data=/var/lib/echo
appFiles=(server.mjs directory.mjs login-guard.mjs push.mjs index.html sw.js manifest.webmanifest js css icons)

[[ $EUID -eq 0 ]] || die '请用 sudo 运行'
[[ $domain =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || die '用法：sudo bash deploy/install.sh 小写域名'
. /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || die '这个脚本只支持 Ubuntu 24.04'
for file in "${appFiles[@]}"; do [[ -e $src/$file ]] || die "缺少 $file"; done
[[ $src != "$app" ]] || die "请从上传目录运行，不要在 $app 里运行"

step '安装基础软件'
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg openssl certbot

step '核对域名和公网 IP'
publicIp=$(curl -4fsS --max-time 10 https://checkip.amazonaws.com | tr -d '[:space:]')
privateIp=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
ipv4='^([0-9]{1,3}\.){3}[0-9]{1,3}$'
[[ $publicIp =~ $ipv4 && $privateIp =~ $ipv4 ]] || die '无法确定服务器 IP'
resolved=$(getent ahostsv4 "$domain" | awk '{print $1}' | sort -u || true)
[[ $resolved == "$publicIp" ]] || die "$domain 解析到 [${resolved//$'\n'/ }]，应当只指向 $publicIp。改好 A 记录、等解析生效后再运行"
if getent ahostsv6 "$domain" | awk '{print $1}' | grep -v '^::ffff:' | grep -q :; then
  die "$domain 有 AAAA 记录，但 Echo 这里只监听 IPv4，请先删除 AAAA 记录"
fi

step '安装 Node.js 24'
if ! command -v node >/dev/null || [[ $(node -p 'process.versions.node.split(".")[0]') != 24 ]]; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
  chmod 644 /usr/share/keyrings/nodesource.gpg
  echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
  # 避免 Ubuntu 自带的旧版 nodejs 被选中
  printf 'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 1001\n' >/etc/apt/preferences.d/nodejs
  apt-get update
  apt-get install -y nodejs
fi
[[ $(/usr/bin/node -p 'process.versions.node.split(".")[0]') == 24 ]] || die '/usr/bin/node 不是 Node.js 24'

step '准备用户、目录和密钥'
id echoapp &>/dev/null || useradd --system --home-dir "$data" --shell /usr/sbin/nologin echoapp
install -d -m 750 -o root -g echoapp "$conf" "$conf/tls"
install -d -m 700 -o echoapp -g echoapp "$data" "$data/backups"
# 已有密钥继续使用，否则已发出的口令会失效
saved(){ [[ ! -f $conf/echo.env ]] || sed -n "s/^$1=//p" "$conf/echo.env"; }
password=$(saved ECHO_PASSWORD)
turnSecret=$(saved TURN_SECRET)
password=${password:-$(openssl rand -hex 16)}
turnSecret=${turnSecret:-$(openssl rand -hex 32)}

step '申请 HTTPS 证书（首次会询问邮箱和 Let’s Encrypt 条款）'
certbot certonly --standalone --cert-name "$domain" -d "$domain" --keep-until-expiring ||
  die '证书申请失败。确认云防火墙已放行 TCP 80，并且没有别的程序占用 80 端口'
cat >/etc/letsencrypt/renewal-hooks/deploy/echo <<HOOK
#!/bin/sh
# 续期后更新 Echo 使用的证书。Echo 在每日维护时重启，避免白天打断通话。
set -e
live=/etc/letsencrypt/live/$domain
[ -z "\$RENEWED_LINEAGE" ] || [ "\$RENEWED_LINEAGE" = "\$live" ] || exit 0
install -m 640 -o root -g echoapp "\$live/fullchain.pem" "\$live/privkey.pem" $conf/tls/
touch $conf/tls/renewed
HOOK
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/echo
/etc/letsencrypt/renewal-hooks/deploy/echo

step '写入 Echo 配置'
(umask 077; cat >"$conf/echo.env" <<ENV
HOST=0.0.0.0
PORT=443
TLS_CERT=$conf/tls/fullchain.pem
TLS_KEY=$conf/tls/privkey.pem
ECHO_DB=$data/echo.sqlite
ECHO_PASSWORD=$password
ICE_SERVERS='[{"urls":"stun:$domain:3478"}]'
TURN_URLS='["turn:$domain:3478?transport=udp","turn:$domain:3478?transport=tcp"]'
TURN_SECRET=$turnSecret
ENV
)

step '配置 TURN 中继'
apt-get install -y coturn
turnConf=$(mktemp)
cat >"$turnConf" <<TURN
# 由 Echo 的 deploy/install.sh 生成，重新运行会覆盖
listening-ip=$privateIp
relay-ip=$privateIp
external-ip=$publicIp/$privateIp
listening-port=3478
min-port=49152
max-port=50151
realm=$domain
fingerprint
use-auth-secret
static-auth-secret=$turnSecret
user-quota=60
total-quota=900
no-cli
no-tls
no-dtls
no-tcp-relay
no-multicast-peers
syslog
# 禁止借中继访问云内网、元数据服务和其他私有地址
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
# 双方都走中继时，对端就是本机
allowed-peer-ip=$privateIp
TURN
install -m 640 -o root -g turnserver "$turnConf" /etc/turnserver.conf
rm -f "$turnConf"
systemctl enable coturn
systemctl restart coturn

step '安装 Echo 程序'
rm -rf "$app.new"
install -d -m 755 "$app.new"
for file in "${appFiles[@]}"; do cp -r "$src/$file" "$app.new/"; done
install -m 644 "$src/deploy/backup.mjs" "$app.new/backup.mjs"
chown -R root:root "$app.new"
chmod -R u=rwX,go=rX "$app.new"

cat >/etc/systemd/system/echo-server.service <<UNIT
[Unit]
Description=Echo voice server
Wants=network-online.target
After=network-online.target

[Service]
User=echoapp
Group=echoapp
WorkingDirectory=$app
EnvironmentFile=$conf/echo.env
ExecStart=/usr/bin/node server.mjs
Restart=always
RestartSec=3
UMask=0077
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$data
ProtectHome=true
PrivateTmp=true
PrivateDevices=true

[Install]
WantedBy=multi-user.target
UNIT

cat >/etc/systemd/system/echo-maintenance.service <<UNIT
[Unit]
Description=Back up Echo and apply renewed certificates

[Service]
Type=oneshot
ExecStart=/usr/sbin/runuser -u echoapp -- /usr/bin/node $app/backup.mjs $data/echo.sqlite $data/backups
# 备份失败也要换证书，所以放在 ExecStopPost
ExecStopPost=/bin/sh -c 'if [ -e $conf/tls/renewed ]; then systemctl restart echo-server && rm -f $conf/tls/renewed; fi'
UNIT

cat >/etc/systemd/system/echo-maintenance.timer <<UNIT
[Unit]
Description=Daily Echo maintenance

[Timer]
OnCalendar=*-*-* 04:00:00 Asia/Shanghai
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload

step '启动 Echo'
if [[ -f $data/echo.sqlite ]]; then
  runuser -u echoapp -- /usr/bin/node "$app.new/backup.mjs" "$data/echo.sqlite" "$data/backups"
fi
systemctl stop echo-server 2>/dev/null || true
rm -rf "$app.old"
[[ ! -d $app ]] || mv "$app" "$app.old"
mv "$app.new" "$app"
systemctl enable echo-server
systemctl restart echo-server
healthy(){
  for _ in {1..20}; do
    curl -fsS --max-time 3 --resolve "$domain:443:127.0.0.1" "https://$domain/" -o /dev/null 2>/dev/null && return 0
    sleep 1
  done
  return 1
}
if ! healthy; then
  journalctl -u echo-server -n 30 --no-pager >&2 || true
  if [[ -d $app.old ]]; then
    systemctl stop echo-server
    rm -rf "$app.failed"
    mv "$app" "$app.failed"
    mv "$app.old" "$app"
    systemctl start echo-server
    healthy && die "新版本没有正常启动，已换回旧程序。更新前的数据库备份在 $data/backups"
  fi
  die 'Echo 没有正常启动，日志见上方'
fi
rm -f "$conf/tls/renewed"
systemctl enable --now echo-maintenance.timer
systemctl is-active --quiet coturn || die 'coturn 没有运行，查看：sudo journalctl -u coturn -n 50'

step '完成'
cat <<DONE
Echo 地址：https://$domain
查看服务器口令：sudo sed -n 's/^ECHO_PASSWORD=//p' $conf/echo.env

本机检查已通过。还要在云控制台防火墙放行，外网才能使用：
  TCP 80            证书申请和续期（需要一直放行）
  TCP 443           Echo
  TCP 和 UDP 3478   STUN / TURN
  UDP 49152-50151   TURN 中继
DONE
