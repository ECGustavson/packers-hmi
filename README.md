# Packers HMI

React HMI for the Packers fill stations: Productivity 2000 over Modbus TCP, stations 1–3.
Built from the react-hmi template; the PLC contract is the handoff doc (`claude/hmi-handoff.md` in the
Packers project).

## Packers-specific parts

- `server/tools/make-tags.mjs` builds `server/modbus-tags.json` from the PLC's tag export,
  `plc/ExportTags_basic.csv`. Productivity Suite assigns the HmiStation addresses itself and reassigns them
  all when a member is added, so after any PLC tag change: export the tags (Basic, CSV) over that file, run
  `node tools/make-tags.mjs` in `server`, commit both files and restart the server. The script stops without
  writing anything if a member the HMI uses is missing or has no address. The script itself only lists which
  members the HMI uses, which the screens may write, and the ranges of settings.
  Tag names: `Global.<Member>`, `Station<n>.<Member>`, and `Station<n>.<Member><i>` for ingredient
  arrays (1 Regular, 2 Cozy, 3 Neutral, 4 Iso; dyes 5 Red, 6 Blue, 7 Yellow, 8 Black).
- Colors: dyes run only on the color station (`EnableColors`). The station screen's "Make color station" /
  "Disable colors" button sends `EnableColorsCmd` and is greyed out unless the stations involved are Idle.
  The dye valves are shared, so every Outputs tab lists them and the header shows "Dyes not in Auto".
- `server/src/app.ts` runs in the HMI server, so it works with no screen open:
  - Heartbeat: `Global.WatchdogWord` counts up once a second.
  - Recipe lookup: answers the PLC's `RequestSeq` handshake from the recipe library, `ResponseSeq` last.
  - Manual UPC: screens send `{ type: 'manualUpc', station, upc }`; the server writes `ManualUPC`, then
    `ManualSubmit`.
  - Recipe library: sent to every screen as `{ type: 'recipes' }`. Supervisor and up can send
    `recipes.save` (with `originalUpc` to edit) and `recipes.delete`.
- `server/src/recipes.ts` stores recipes in `server/data/recipes.json` (kept across deploys, not in git).
- Screens can only write what the tag map marks writable. Handshake and heartbeat tags are server-only.
- `server/recipes-seed.json` is the starting recipe library (84 recipes from the old 1280 database). It's copied
  to `server/data/recipes.json` on first run only; after that, the library is whatever's in `data/`.
  Recipes have 8 setpoints; a library saved with 4 gets the dyes added at 0 g the next time the server starts.
- Screens are in `web/src/packers/`: Home, Station, Recipes, Outputs, Settings and Calibration, laid out for
  the 1280x800 TN101. Code text (states, alarms, warnings, scan and calibration messages) is in `codes.ts`.

Roles on the screens:

| Action | Role |
|---|---|
| Start, Stop, Zero, Reset alarm, enter or reload a UPC | Operator |
| Preact, tolerance, auto preact, time alarms, reset counts, recipe edits, hand/off/auto, color station | Supervisor |
| Process settings, calibration | Maintenance |
| Users | Admin |

## From the template: React HMI (TwinCAT ADS or Modbus TCP)

React + TypeScript screens in the browser, a small Node server that talks to the PLC.
Set `DRIVER` in `.env`: `ads` for Beckhoff TwinCAT, `modbus` for Modbus TCP PLCs (AutomationDirect CLICK,
Productivity and others). The screens are the same either way.

## Layout

```
plc/        PLC data types and the variable list the HMI uses (the tag list lives here)
server/     Node server: PLC <-> WebSocket bridge, logins
  src/drivers/    ads.ts (Beckhoff), modbus.ts (Modbus TCP), driver.ts (the interface both implement)
  modbus-tags.json  Modbus tag map (DRIVER=modbus only)
  .env        Per-machine settings (copy from .env.example)
  data/       users.json, created on first run (not in git, kept across deploys)
web/        React screens
  src/App.tsx          The screens (edit per project)
  src/components.tsx   SetpointEntry, AnalogReadout, Readout, CommandButton
  src/connection.tsx   Server connection: values, writes, login session, user list
  src/session.tsx      Account button and login dialog
  src/UsersScreen.tsx  User management (Admin)
  src/Numpad.tsx, PinPad.tsx, TextPad.tsx, Modal.tsx   On-screen keypads and dialogs
  src/roles.ts, types.ts   Roles, and the TypeScript mirror of ST_Analog
deploy/     Deploy scripts, systemd service, docker-compose.yml
Dockerfile  Builds one image with the frontend and server
```

## Start a new project (Beckhoff)

1. Create a repo from this template and clone it.
2. Add `ST_Analog` to the TwinCAT project, then declare HMI variables in `GVL_HMI` (see `plc/`).
   Mark writable ones with `{attribute 'hmi_write'}`. On a writable `ST_Analog`, the HMI can only
   write `fValue`; range and units stay PLC-owned.
3. Copy `server/.env.example` to `server/.env` and set the PLC address.
4. Build the screens in `web/src/App.tsx`, one line per item:

   | Component | PLC type | Use |
   |---|---|---|
   | `<SetpointEntry label tag />` | `ST_Analog` + `hmi_write` | Operator setpoint, opens the numpad |
   | `<AnalogReadout label tag />` | `ST_Analog` | Process value with units |
   | `<Readout label tag unit />` | any number | Counters and plain values |
   | `<CommandButton tag>` | `BOOL` + `hmi_write` | Momentary command, PLC clears it |
   | `<TextReadout label tag />` | `STRING` | Text from the PLC |
   | `<TextEntry label tag maxLength />` | `STRING`, writable | Text entry, opens the on-screen keyboard |

   Add `minRole="supervisor"` (or `maint`, `admin`) to limit who can use a control. The default is `operator`.

   Add `holdMs={1000}` to `CommandButton`, `SetpointEntry` or `TextEntry` to require a press-and-hold that
   long before it acts. A fill bar shows progress; releasing early or sliding off cancels. The default (0) is a
   normal tap.

## Start a new project (Modbus TCP)

1. Create a repo from this template and clone it.
2. List the tags in `server/modbus-tags.json`: a name for each, its Modbus address, type, and whether
   the HMI may write it. Add `min`, `max` and `eu` to show a number as `ST_Analog` (setpoint or readout
   with units).
3. Copy `server/.env.example` to `server/.env`. Set `DRIVER=modbus` and `MODBUS_HOST`.
4. Build the screens in `web/src/App.tsx` using the names from the tag map.

| Address | Table | Types | HMI can write |
|---|---|---|---|
| `0xxxxx` | Coil | BOOL | with `"writable": true` |
| `1xxxxx` | Discrete input | BOOL | no |
| `3xxxxx` | Input register | INT, UINT, DINT, UDINT, REAL, STRING | no |
| `4xxxxx` | Holding register | INT, UINT, DINT, UDINT, REAL, STRING | with `"writable": true` |

Addresses are 1-based, as shown in most PLC software (`400001` is the first holding register), and written
as strings. 32-bit types use two registers; `MODBUS_WORD_ORDER=low-first` matches AutomationDirect PLCs.

`STRING` tags also need `"length"`, the max characters (1 to 200), and use one register per two characters:
`{ "address": "400101", "type": "STRING", "length": 20, "writable": true }`. The first character goes in
the high byte, as AutomationDirect stores it (`MODBUS_STRING_BYTE_ORDER=low-first` for PLCs that swap).
Plain ASCII only. A write always fills every register the tag owns, so a shorter value clears the old text.

Differences from Beckhoff:
- The tag list comes from the JSON map, not the PLC. Edit it and redeploy when tags change.
- `min`, `max` and `eu` live in the map, not the PLC.
- Values are polled every `MODBUS_POLL_MS` (default 250 ms). Neighboring addresses are read in one request.
- The PLC program still has to clamp setpoints and clear momentary command bits, same as on Beckhoff.
- The server starts even if the PLC is off and keeps retrying. A bad tag map stops it at startup with a
  message naming the bad entry. An address the PLC rejects is logged once and the rest keep working.

## PLC connection loss

If the PLC drops (either driver), screens show "PLC disconnected", grey out the last known values,
disable controls, and the server refuses writes. Everything recovers on its own when the PLC is back.

## Users and roles

Roles, lowest to highest: Operator, Supervisor, Maintenance, Admin. Each role can do everything below it.

- **Operator auto-login** (`AUTO_LOGIN_OPERATOR=true`, the default): screens open with Operator rights and no login.
  Tapping a locked control opens the login dialog. With `false`, nothing can be changed until someone logs in.
- **Logging in:** tap the account button, pick your name, enter your PIN (4 to 8 digits).
  5 wrong PINs lock that user out for 60 seconds.
- **Timeout:** a login drops back to the default after `LOGIN_TIMEOUT_MIN` idle minutes (default 10).
- **Managing users:** an Admin logs in, taps their name, then Manage users. There must always be at least one Admin.
- **First run:** the server creates a user "Admin" with a random PIN and prints it in the log
  (`journalctl -u hmi` or `docker logs hmi`). Log in and change it.
- **Lost the Admin PIN:** stop the server, delete `data/users.json`, and start it again. A new Admin and PIN
  are created. This removes all users.

Which role a control needs is set on the screens with `minRole`. The server requires a login (or Operator
auto-login) for any write and Admin for user changes, but doesn't check per-control roles itself.

The server reads the tag list from the PLC at startup, and again after every download or online change.

## Develop on your laptop

Needs Node.js 20.19 or newer (the current LTS from nodejs.org is best). Check with `node -v`.

```
cd server && npm i && npm start       # needs an ADS route to the PLC
cd web && npm i && npm run dev        # open the URL Vite prints
```

## Packers HMI PC (Debian 13, GNOME)

The PC pulls the code from GitHub and builds it itself, so commit and push first. One-time setup, on the PC:

```
sudo apt install git
sudo git clone https://github.com/ECGustavson/packers-hmi.git /opt/hmi
nmcli device                                   # find the PLC-side NIC name
sudo bash /opt/hmi/deploy/setup-debian.sh <kiosk-user> <plc-nic> 192.168.20.1/24 <plc-ip>
sudo reboot
```

`setup-debian.sh` gives the PLC NIC a static IP (no gateway), installs Node 24 and Chromium, builds the
HMI, installs the `hmi` service, points `server/.env` at the PLC, and sets GDM auto-login with Chromium
full screen on the HMI (no blanking, lock screen or GNOME on-screen keyboard). Safe to run again.

The first-run Admin PIN is in the log: `journalctl -u hmi | grep 'First run'`.

To update after pushing changes:

```
sudo bash /opt/hmi/deploy/update.sh
```

To get out of the kiosk for maintenance, SSH in and run `pkill -f kiosk.sh; pkill chromium` (it comes back at next login).

`deploy/deploy.sh` (rsync from a laptop) and the Docker scripts below still work for other machines.

## Check the service

```
systemctl status hmi
journalctl -u hmi -f        # live logs
```

## Deploy with Docker (alternative to systemd)

Needs Docker on your laptop (Docker Desktop includes the ARM cross-build support) and on the IPC. On Windows, run the script from WSL or Git Bash.

One-time IPC setup:

```
sudo mkdir -p /opt/hmi && sudo chown $USER /opt/hmi
sudo usermod -aG docker $USER      # log out and back in afterwards
```

Deploy from your laptop:

```
./deploy/deploy-docker.sh user@192.168.1.50                 # CX9240 (ARM)
./deploy/deploy-docker.sh user@192.168.1.50 linux/amd64     # x86 IPC
```

On the first deploy, `.env` is created from the example. Edit `/opt/hmi/.env` on the IPC if the defaults don't fit, then run `docker compose up -d` in `/opt/hmi`.

Check the container:

```
docker ps
docker logs -f hmi
```
