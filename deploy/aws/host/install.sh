#!/bin/bash
# Idempotent host configuration for the Seance demo instance (Amazon Linux 2023).
# Usage: install.sh <log-group> <region>
# Run as root from an extracted source bundle. Running it twice changes nothing.
set -euo pipefail

LOG_GROUP=${1:?log group required}
REGION=${2:?region required}
HOST_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT

# Writes stdin to a file only if the content differs. Returns 0 when it changed.
write_if_changed() {
  local target=$1 mode=$2 tmp="$WORK_DIR/candidate"
  cat > "$tmp"
  if [[ -f "$target" ]] && cmp -s "$tmp" "$target"; then
    return 1
  fi
  install -D -m "$mode" "$tmp" "$target"
  return 0
}

echo "== swap (2 GB safety margin, not capacity)"
if ! swapon --show=NAME --noheadings | grep -qx /swapfile; then
  if [[ ! -f /swapfile ]]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
fi
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
if echo 'vm.swappiness=10' | write_if_changed /etc/sysctl.d/90-seance.conf 644; then
  sysctl --system > /dev/null
fi

echo "== journald size cap"
if printf '[Journal]\nSystemMaxUse=200M\n' | write_if_changed /etc/systemd/journald.conf.d/90-seance.conf 644; then
  systemctl restart systemd-journald
fi

echo "== Docker daemon (logs to CloudWatch, live-restore)"
dnf install -y -q docker
cat <<EOF | write_if_changed /etc/docker/daemon.json 644 && docker_changed=1 || docker_changed=0
{
  "log-driver": "awslogs",
  "log-opts": {
    "awslogs-region": "${REGION}",
    "awslogs-group": "${LOG_GROUP}",
    "mode": "non-blocking",
    "max-buffer-size": "4m"
  },
  "live-restore": true
}
EOF
systemctl enable docker
if [[ $docker_changed == 1 ]] || ! systemctl is-active --quiet docker; then
  systemctl restart docker
fi

echo "== automatic security updates (no automatic reboot)"
# Security-only updates are a deliberate choice for an unattended demo: they fix
# vulnerabilities while keeping the package set stable between deploys.
dnf install -y -q dnf-automatic
# Amazon Linux 2023 pins repositories to the AMI release; track the latest release
# so security updates are actually found.
echo latest | write_if_changed /etc/dnf/vars/releasever 644 || true
cat <<'EOF' | write_if_changed /etc/dnf/automatic.conf 644 || true
[commands]
upgrade_type = security
download_updates = yes
apply_updates = yes
reboot = never

[emitters]
emit_via = stdio
EOF
systemctl enable --now dnf-automatic.timer

echo "== Seance units"
units_changed=0
install -d -m 755 /opt/seance/bin /opt/seance/releases
# App environment (origin secret) is written by deploy.sh; the unit needs the file to exist.
install -d -m 700 /etc/seance
if [[ ! -f /etc/seance/app.env ]]; then
  install -m 600 /dev/null /etc/seance/app.env
fi
write_if_changed /opt/seance/bin/watchdog.sh 755 < "$HOST_DIR/watchdog.sh" || true
for unit in seance.service seance-watchdog.service seance-watchdog.timer seance-prune.service seance-prune.timer; do
  if write_if_changed "/etc/systemd/system/$unit" 644 < "$HOST_DIR/$unit"; then
    units_changed=1
  fi
done
if [[ $units_changed == 1 ]]; then
  systemctl daemon-reload
fi
# The app unit is enabled here and (re)started by deploy.sh once an image exists.
systemctl enable seance.service
systemctl enable --now seance-watchdog.timer seance-prune.timer

echo "== host configuration done"
