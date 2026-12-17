#!/usr/bin/env bash
set -euo pipefail

# Build and install /Applications/EmailBuddy.app (macOS on-demand single-process launcher)
# - Serves the built frontend directly from FastAPI on http://127.0.0.1:8000
# - On-demand only: starts the local backend when you click EmailBuddy.app (no boot daemon)
# - Opens a clean standalone app window via Chrome/Edge/Brave (or default browser fallback)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_PATH="${EMAILBUDDY_APP_PATH:-/Applications/EmailBuddy.app}"
UV_BIN="$(command -v uv || echo "$HOME/.local/bin/uv")"

if [[ ! -x "$UV_BIN" ]]; then
  echo "Error: uv not found. Please install uv first: https://docs.astral.sh/uv/"
  exit 1
fi

echo "==> 1/3 Building frontend bundle..."
(cd "$REPO_DIR/frontend" && npm run build)

echo "==> 2/3 Generating EmailBuddy macOS app icon..."
TMP_ICON_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_ICON_DIR"' EXIT
ICONSET_DIR="$TMP_ICON_DIR/AppIcon.iconset"
mkdir -p "$ICONSET_DIR"

python3 - "$TMP_ICON_DIR/icon_1024.png" <<'PYEOF'
import math
import struct
import sys
import zlib

out_path = sys.argv[1]
W = H = 1024

# Notion Blue (#0075DE) rounded macOS app icon with crisp white envelope glyph
bg_r, bg_g, bg_b = 0x00, 0x75, 0xDE
bg_r2, bg_g2, bg_b2 = 0x00, 0x5B, 0xAB  # subtle bottom gradient
pad = 96
radius = 216

# Envelope geometry inside icon
env_l, env_r = 252, 772
env_t, env_b = 332, 692
stroke = 46

def point_seg_dist(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    if l2 == 0:
        return math.hypot(px - x1, py - y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))

rows = []
cx_mid = (env_l + env_r) / 2.0
flap_y = env_t + 195.0

for y in range(H):
    row = bytearray()
    row.append(0)  # PNG filter type 0
    gy = y / (H - 1)
    r_bg = int(bg_r * (1 - gy * 0.25) + bg_r2 * (gy * 0.25))
    g_bg = int(bg_g * (1 - gy * 0.25) + bg_g2 * (gy * 0.25))
    b_bg = int(bg_b * (1 - gy * 0.25) + bg_b2 * (gy * 0.25))

    for x in range(W):
        # Signed distance to rounded rect [pad, W-pad]
        qx = max(abs(x - W / 2.0) - (W / 2.0 - pad - radius), 0.0)
        qy = max(abs(y - H / 2.0) - (H / 2.0 - pad - radius), 0.0)
        dist = math.hypot(qx, qy) - radius
        if dist > 1.0:
            row.extend((0, 0, 0, 0))
            continue

        alpha = 255 if dist <= 0.0 else int(max(0.0, min(1.0, 1.0 - dist)) * 255)

        # Check envelope outline (rounded rect stroke) + V-flap
        is_white = False
        # Outer envelope rect [env_l, env_r] x [env_t, env_b] with corner radius 36
        er = 36.0
        ex = max(abs(x - (env_l + env_r) / 2.0) - ((env_r - env_l) / 2.0 - er), 0.0)
        ey = max(abs(y - (env_t + env_b) / 2.0) - ((env_b - env_t) / 2.0 - er), 0.0)
        edist = math.hypot(ex, ey) - er
        if -stroke <= edist <= 0.0:
            is_white = True
        elif edist < 0.0:
            # Flap lines from top corners to center
            d1 = point_seg_dist(x, y, env_l + 24, env_t + 26, cx_mid, flap_y)
            d2 = point_seg_dist(x, y, env_r - 24, env_t + 26, cx_mid, flap_y)
            if min(d1, d2) <= stroke * 0.52:
                is_white = True

        if is_white:
            row.extend((255, 255, 255, alpha))
        else:
            row.extend((r_bg, g_bg, b_bg, alpha))
    rows.append(bytes(row))

def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

ihdr = struct.pack(">IIBBBBB", W, H, 8, 6, 0, 0, 0)
idat = zlib.compress(b"".join(rows), level=6)
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
with open(out_path, "wb") as f:
    f.write(png)
PYEOF

for sz in 16 32 128 256 512; do
  sips -z "$sz" "$sz" "$TMP_ICON_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
  dbl=$((sz * 2))
  sips -z "$dbl" "$dbl" "$TMP_ICON_DIR/icon_1024.png" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
done

echo "==> 3/3 Creating $APP_PATH ..."
rm -rf "$APP_PATH"
mkdir -p "$APP_PATH/Contents/MacOS" "$APP_PATH/Contents/Resources"
iconutil -c icns "$ICONSET_DIR" -o "$APP_PATH/Contents/Resources/AppIcon.icns"

cat > "$APP_PATH/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>EmailBuddy</string>
  <key>CFBundleDisplayName</key>
  <string>EmailBuddy</string>
  <key>CFBundleIdentifier</key>
  <string>local.emailbuddy.app</string>
  <key>CFBundleVersion</key>
  <string>2.1.0</string>
  <key>CFBundleShortVersionString</key>
  <string>2.1.0</string>
  <key>CFBundleExecutable</key>
  <string>EmailBuddy</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
PLIST

PLIST_LABEL="local.emailbuddy.server"
PLIST_PATH="$HOME/Library/LaunchAgents/${PLIST_LABEL}.plist"
UVICORN_BIN="$REPO_DIR/backend/.venv/bin/uvicorn"

if [[ ! -x "$UVICORN_BIN" ]]; then
  echo "==> Syncing backend virtualenv..."
  (cd "$REPO_DIR/backend" && "$UV_BIN" sync)
fi

mkdir -p "$HOME/Library/LaunchAgents" "$REPO_DIR/data/logs"

# Register an ON-DEMAND ONLY LaunchAgent (RunAtLoad=false, KeepAlive=false).
# It NEVER starts on boot/login; it only starts when EmailBuddy.app triggers launchctl kickstart,
# and stays cleanly alive after the .app launcher hands off to the standalone browser window.
cat > "$PLIST_PATH" <<AGENTPLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${PLIST_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${UVICORN_BIN}</string>
    <string>app.main:app</string>
    <string>--host</string>
    <string>127.0.0.1</string>
    <string>--port</string>
    <string>8000</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${REPO_DIR}/backend</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>EMAILBUDDY_FRONTEND_ORIGIN</key>
    <string>http://127.0.0.1:8000</string>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:${HOME}/.local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <false/>
  <key>KeepAlive</key>
  <false/>
  <key>StandardOutPath</key>
  <string>${REPO_DIR}/data/logs/server.log</string>
  <key>StandardErrorPath</key>
  <string>${REPO_DIR}/data/logs/server.log</string>
</dict>
</plist>
AGENTPLIST

GUI_DOMAIN="gui/$(id -u)"
launchctl bootout "$GUI_DOMAIN/$PLIST_LABEL" 2>/dev/null || true
launchctl bootstrap "$GUI_DOMAIN" "$PLIST_PATH"

cat > "$APP_PATH/Contents/MacOS/EmailBuddy" <<LAUNCHER
#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:\$HOME/.local/bin:/usr/bin:/bin:\$PATH"
REPO_DIR="$REPO_DIR"
APP_URL="http://127.0.0.1:8000"
HEALTH_URL="\$APP_URL/api/health"
LOG_FILE="\$REPO_DIR/data/logs/server.log"
PLIST_LABEL="$PLIST_LABEL"
PLIST_PATH="$PLIST_PATH"
GUI_DOMAIN="gui/\$(id -u)"

# 1. On-demand backend startup via launchd (RunAtLoad=false, only starts when you open this App)
if ! curl -sf "\$HEALTH_URL" >/dev/null 2>&1; then
  launchctl kickstart "\$GUI_DOMAIN/\$PLIST_LABEL" 2>/dev/null || {
    launchctl bootstrap "\$GUI_DOMAIN" "\$PLIST_PATH" 2>/dev/null || true
    launchctl kickstart "\$GUI_DOMAIN/\$PLIST_LABEL"
  }

  READY=0
  for _ in \$(seq 1 40); do
    if curl -sf "\$HEALTH_URL" >/dev/null 2>&1; then
      READY=1
      break
    fi
    sleep 0.25
  done

  if [[ "\$READY" -ne 1 ]]; then
    osascript -e "display alert \"EmailBuddy 启动失败\" message \"本地后端未能正常启动，请查看日志：\n\$LOG_FILE\" as critical"
    exit 1
  fi
fi

# 2. Open standalone app window (Chrome / Edge / Brave / Chromium) or fallback to default browser
if [[ -d "/Applications/Google Chrome.app" ]]; then
  open -na "Google Chrome" --args --app="\$APP_URL" --window-size=1280,860
elif [[ -d "/Applications/Microsoft Edge.app" ]]; then
  open -na "Microsoft Edge" --args --app="\$APP_URL" --window-size=1280,860
elif [[ -d "/Applications/Brave Browser.app" ]]; then
  open -na "Brave Browser" --args --app="\$APP_URL" --window-size=1280,860
elif [[ -d "/Applications/Chromium.app" ]]; then
  open -na "Chromium" --args --app="\$APP_URL" --window-size=1280,860
else
  open "\$APP_URL"
fi
LAUNCHER

chmod +x "$APP_PATH/Contents/MacOS/EmailBuddy"
# Touch app bundle so Finder / Launchpad / Spotlight picks up the new icon immediately
touch "$APP_PATH"

echo ""
echo "Done! Installed $APP_PATH"
echo "You can now launch EmailBuddy from Applications, Spotlight (Cmd+Space -> EmailBuddy), or drag it to your Dock."
