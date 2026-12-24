#!/usr/bin/env bash
# Runs on the server as root. deploy.mjs copies it there together with the other files.
set -euo pipefail
cd "$(dirname "$0")"

LIVEKIT=1.14.1
LIVEKIT_SHA256=29343c0fec9fd0ef87e68fd339eb7aae4b8c9c22217db7b5695bb0290f91eb54

if [[ $(uname -m) != x86_64 ]]; then
  echo "This script supports only x86_64 servers." >&2
  exit 1
fi

# Older releases have no Caddy package.
. /etc/os-release
if [[ $ID != ubuntu ]] || dpkg --compare-versions "$VERSION_ID" lt 24.04; then
  echo "This script needs Ubuntu 24.04 or newer, but the server runs $PRETTY_NAME." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -qy caddy curl iptables-persistent

if ! /usr/local/bin/livekit-server --version 2>/dev/null | grep -qF "$LIVEKIT"; then
  curl -fsSL -o livekit.tar.gz \
    "https://github.com/livekit/livekit/releases/download/v$LIVEKIT/livekit_${LIVEKIT}_linux_amd64.tar.gz"
  echo "$LIVEKIT_SHA256  livekit.tar.gz" | sha256sum --check --quiet
  tar -xzf livekit.tar.gz livekit-server
  install -m 755 livekit-server /usr/local/bin/
fi

install -m 755 dadis-server /usr/local/bin/
install -d -m 755 /etc/dadis
install -m 644 livekit.yaml /etc/dadis/
install -m 600 server.env livekit.env /etc/dadis/
install -m 644 dadis.service livekit.service /etc/systemd/system/
install -m 644 Caddyfile /etc/caddy/Caddyfile

# The images of Oracle reject everything except SSH, in addition to the Security List.
allow() {
  iptables -C INPUT -p "$1" --dport "$2" -j ACCEPT 2>/dev/null ||
    iptables -I INPUT -p "$1" --dport "$2" -j ACCEPT
}
allow tcp 80    # certificate
allow tcp 443   # lobby and signaling
allow udp 7882  # voice
allow tcp 7881  # voice when UDP is blocked
netfilter-persistent save

systemctl daemon-reload
systemctl enable --quiet livekit dadis caddy
systemctl restart livekit dadis caddy
# LiveKit first finds out its public address, which takes a few seconds.
for port in 7880/ 3000/health; do
  curl -fsS -o /dev/null --retry 30 --retry-delay 1 --retry-all-errors "http://127.0.0.1:$port" 2>/dev/null ||
    { echo "Port ${port%%/*} does not answer. See: sudo journalctl -u livekit -u dadis -n 50" >&2; exit 1; }
done
systemctl is-active livekit dadis caddy
