#!/usr/bin/env bash
# Started at login (GNOME autostart, see setup-debian.sh). Waits for the HMI server, then shows it
# full screen. If the browser closes or crashes, it comes back in 2 seconds.
# To get out for maintenance: SSH in and run  pkill -f kiosk.sh; pkill chromium
URL="${HMI_URL:-http://localhost:3000}"

until curl -fs -o /dev/null "$URL"; do sleep 1; done

while true; do
  chromium \
    --kiosk "$URL" \
    --ozone-platform-hint=auto \
    --noerrdialogs --disable-infobars --disable-session-crashed-bubble \
    --disable-pinch --overscroll-history-navigation=0 \
    --password-store=basic --no-first-run \
    --check-for-update-interval=31536000
  sleep 2
done
