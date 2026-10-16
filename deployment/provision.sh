#!/bin/bash
set -euo pipefail
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
python3 "$script_dir/configure_firewall.py" --check
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg ufw python3
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
printf '%s\n' 'deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable' > /etc/apt/sources.list.d/docker.list
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/caddy.gpg
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | sed 's@/usr/share/keyrings/caddy-stable-archive-keyring.gpg@/etc/apt/keyrings/caddy.gpg@g' > /etc/apt/sources.list.d/caddy-stable.list
apt-get update -qq
apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin caddy
systemctl enable --now docker caddy
if ! swapon --show | grep -q /swapfile; then
    if [ ! -e /swapfile ]; then
        fallocate -l 2G /swapfile
        chmod 600 /swapfile
        mkswap /swapfile >/dev/null
    fi
    swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || printf '%s\n' '/swapfile none swap sw 0 0' >> /etc/fstab
fi
id qldapm-deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash qldapm-deploy
install -d -m 700 -o qldapm-deploy -g qldapm-deploy /home/qldapm-deploy/.ssh
install -d -m 755 /opt/qldapm /opt/qldapm/releases
install -d -m 700 /opt/qldapm/secrets /opt/qldapm/backups
python3 "$script_dir/configure_firewall.py"
printf '\nBOOTSTRAP OK\n'
docker --version
caddy version
free -m
