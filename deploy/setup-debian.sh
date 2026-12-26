#!/usr/bin/env bash
# One-time setup of the HMI PC (Debian 13, GNOME). Run from the repo cloned to /opt/hmi:
#
#   sudo git clone https://github.com/ECGustavson/packers-hmi.git /opt/hmi
#   sudo bash /opt/hmi/deploy/setup-debian.sh <kiosk-user> <plc-nic> <hmi-ip/prefix> <plc-ip>
#   e.g. sudo bash /opt/hmi/deploy/setup-debian.sh operator enp3s0 192.168.20.1/24 192.168.20.10
#
# Find the NIC name with:  nmcli device
#
# What it does:
#   1. Static IP on the PLC NIC (no gateway, so internet stays on the other NIC)
#   2. Node.js 24, Chromium
#   3. Builds the HMI and installs it as the "hmi" systemd service (starts at boot)
#   4. GDM auto-login for <kiosk-user>, Chromium full screen on the HMI at login,
#      no screen blanking, lock screen, notifications or GNOME's own on-screen keyboard
# Safe to run again.
set -euo pipefail

KIOSK_USER="${1:?Usage: setup-debian.sh <kiosk-user> <plc-nic> <hmi-ip/prefix> <plc-ip>}"
PLC_NIC="${2:?missing <plc-nic>}"
HMI_IP="${3:?missing <hmi-ip/prefix>, e.g. 192.168.20.1/24}"
PLC_IP="${4:?missing <plc-ip>}"
APP_DIR=/opt/hmi

[[ $EUID -eq 0 ]] || { echo "Run with sudo"; exit 1; }
id "$KIOSK_USER" >/dev/null 2>&1 || { echo "No user named $KIOSK_USER"; exit 1; }
[[ -d $APP_DIR/server ]] || { echo "Clone the repo to $APP_DIR first"; exit 1; }
[[ $HMI_IP == */* ]] || { echo "Give the HMI IP with a prefix, e.g. 192.168.20.1/24"; exit 1; }

echo "== 1. PLC network on $PLC_NIC: $HMI_IP"
nmcli device show "$PLC_NIC" >/dev/null 2>&1 || { echo "No NIC named $PLC_NIC (see: nmcli device)"; exit 1; }
if grep -Eq "^\s*(auto|allow-hotplug|iface)\s+$PLC_NIC\b" /etc/network/interfaces 2>/dev/null; then
  echo "  $PLC_NIC is set up in /etc/network/interfaces, so NetworkManager ignores it."
  echo "  Remove its lines from that file, reboot, and run this again."
  exit 1
fi
nmcli connection delete plc >/dev/null 2>&1 || true
nmcli connection add type ethernet ifname "$PLC_NIC" con-name plc \
  ipv4.method manual ipv4.addresses "$HMI_IP" ipv4.never-default yes \
  ipv6.method disabled connection.autoconnect yes >/dev/null
nmcli connection up plc >/dev/null || echo "  (link is down - it will come up when the PLC cable is connected)"

echo "== 2. Packages"
apt-get update -qq
apt-get install -y -qq curl ca-certificates git chromium >/dev/null
if ! command -v node >/dev/null || [[ $(node -p 'process.versions.node.split(".")[0]') -lt 24 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
echo "  node $(node -v), npm $(npm -v)"

echo "== 3. HMI server"
if [[ ! -f $APP_DIR/server/.env ]]; then
  cp "$APP_DIR/server/.env.example" "$APP_DIR/server/.env"
fi
# Point at the PLC (kept on later runs unless the IP changes)
sed -i -E "s|^MODBUS_HOST=[^ #]*|MODBUS_HOST=$PLC_IP|" "$APP_DIR/server/.env"
sed -i -E "s|^DRIVER=[^ #]*|DRIVER=modbus|" "$APP_DIR/server/.env"
(cd "$APP_DIR/web" && npm ci --no-audit --no-fund && npm run build)
(cd "$APP_DIR/server" && npm ci --omit=dev --no-audit --no-fund)
cp "$APP_DIR/deploy/hmi.service" /etc/systemd/system/hmi.service
systemctl daemon-reload
systemctl enable hmi >/dev/null 2>&1
systemctl restart hmi

echo "== 4. Auto-login and kiosk for $KIOSK_USER"
GDM=/etc/gdm3/daemon.conf
grep -q '^\[daemon\]' "$GDM" || echo '[daemon]' >> "$GDM"
sed -i -E '/^#?\s*AutomaticLoginEnable\s*=/d; /^#?\s*AutomaticLogin\s*=/d' "$GDM"
sed -i -E "/^\[daemon\]/a AutomaticLoginEnable=true\nAutomaticLogin=$KIOSK_USER" "$GDM"

HOME_DIR=$(getent passwd "$KIOSK_USER" | cut -d: -f6)
install -d -o "$KIOSK_USER" -g "$KIOSK_USER" "$HOME_DIR/.config" "$HOME_DIR/.config/autostart"
cat > "$HOME_DIR/.config/autostart/hmi-kiosk.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=HMI kiosk
Exec=/bin/bash $APP_DIR/deploy/kiosk.sh
X-GNOME-Autostart-enabled=true
EOF
chown "$KIOSK_USER:$KIOSK_USER" "$HOME_DIR/.config/autostart/hmi-kiosk.desktop"

# GNOME defaults for every user on this PC: never blank, lock or sleep; no banners,
# no GNOME on-screen keyboard (the HMI has its own pads), no welcome tour
install -d /etc/dconf/profile /etc/dconf/db/local.d
printf 'user-db:user\nsystem-db:local\n' > /etc/dconf/profile/user
cat > /etc/dconf/db/local.d/00-hmi <<'EOF'
[org/gnome/desktop/session]
idle-delay=uint32 0

[org/gnome/desktop/screensaver]
lock-enabled=false
idle-activation-enabled=false

[org/gnome/settings-daemon/plugins/power]
sleep-inactive-ac-type='nothing'
sleep-inactive-battery-type='nothing'
idle-dim=false

[org/gnome/desktop/notifications]
show-banners=false

[org/gnome/desktop/a11y/applications]
screen-keyboard-enabled=false

[org/gnome/shell]
welcome-dialog-last-shown-version='999'
EOF
dconf update

echo
echo "Done."
echo "  HMI:        http://localhost:3000  (PLC at $PLC_IP)"
echo "  Admin PIN:  journalctl -u hmi | grep 'First run'"
echo "  Logs:       journalctl -u hmi -f"
echo "  Updates:    sudo bash $APP_DIR/deploy/update.sh"
echo "Reboot to start the kiosk:  sudo reboot"
