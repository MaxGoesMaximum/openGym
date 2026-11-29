#!/usr/bin/env bash
# Setline: rebrand the iPhone app at build time, before `npm run build:mobile` and the
# frontend/ios/ci/add-*.rb scripts run.
#
# Upstream openGym is left untouched in git, so merging new openGym releases stays simple.
# The CI workflow (.github/workflows/setline-ipa.yml) runs this on a fresh checkout.
#
# What it changes (iOS shell only, never catalogue/media):
#   - bundle ids  ch.opengym.app[.*] / ch.duartesantos.opengym  ->  $BUNDLE_ID[.*]
#   - App Group   group.ch.opengym.app                          ->  group.$BUNDLE_ID (or $APP_GROUP)
#   - display name openGym                                      ->  $APP_NAME
#   - drops the applinks:opengym.ch associated domain (openGym's own domain)
#   - optionally drops the NFC entitlement (STRIP_NFC=1), which reseller profiles rarely grant
#
# Usage: BUNDLE_ID=nl.example.setline APP_NAME=Setline scripts/setline/rebrand.sh
set -euo pipefail

BUNDLE_ID=${BUNDLE_ID:?set BUNDLE_ID, e.g. nl.example.setline (must match your provisioning profile)}
APP_NAME=${APP_NAME:-Setline}
APP_GROUP=${APP_GROUP:-group.$BUNDLE_ID}
STRIP_NFC=${STRIP_NFC:-0}

case "$BUNDLE_ID" in
  *[!A-Za-z0-9.-]*|.*|*.|*..*) echo "invalid BUNDLE_ID: $BUNDLE_ID" >&2; exit 1 ;;
esac
case "$APP_GROUP" in
  group.*) ;;
  *) echo "APP_GROUP must start with group.: $APP_GROUP" >&2; exit 1 ;;
esac

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
FRONT="$ROOT/frontend"
cd "$FRONT"

# Files that carry the identifiers. Source, plists, entitlements, the Xcode project, the CI
# Ruby scripts that add the watch app / widgets / asset downloader, and the Capacitor config.
# (A while-read loop, not mapfile: macOS runners ship bash 3.2.)
FILES=()
while IFS= read -r f; do FILES+=("$f"); done < <(grep -rlE 'ch\.opengym\.app|ch\.duartesantos\.opengym' \
  capacitor.config.json ios/App ios/ci \
  --include='*.swift' --include='*.plist' --include='*.entitlements' --include='*.pbxproj' \
  --include='*.rb' --include='*.json' 2>/dev/null | grep -v '/Pods/' || true)

[ "${#FILES[@]}" -gt 0 ] || { echo "no files with openGym identifiers found (already rebranded?)" >&2; exit 1; }

# Escape for sed replacement.
esc() { printf '%s' "$1" | sed -e 's/[\/&.]/\\&/g'; }
B=$(esc "$BUNDLE_ID"); G=$(esc "$APP_GROUP")

for f in "${FILES[@]}"; do
  # Order matters: the App Group first (it contains the bundle id), then the bundle ids.
  sed -i.bak \
    -e "s/group\.ch\.opengym\.app/$G/g" \
    -e "s/ch\.opengym\.app/$B/g" \
    -e "s/ch\.duartesantos\.opengym/$B/g" \
    "$f"
  rm -f "$f.bak"
done
echo "rebranded identifiers in ${#FILES[@]} files -> $BUNDLE_ID / $APP_GROUP"

# Display name (home screen) and Capacitor app name.
PB=/usr/libexec/PlistBuddy
if [ -x "$PB" ]; then
  "$PB" -c "Set :CFBundleDisplayName $APP_NAME" ios/App/App/Info.plist
else
  # Linux fallback for dry runs: the value sits on the line after the key.
  sed -i.bak "/<key>CFBundleDisplayName<\/key>/{n;s|<string>[^<]*</string>|<string>$APP_NAME</string>|;}" ios/App/App/Info.plist
  rm -f ios/App/App/Info.plist.bak
fi
node -e '
  const fs = require("fs"); const f = "capacitor.config.json";
  const c = JSON.parse(fs.readFileSync(f, "utf8")); c.appName = process.argv[1];
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + "\n");' "$APP_NAME"

# Entitlements the fork cannot use.
strip_key() { # file key : removes <key>key</key> and the value element (array/string/true) after it
  python3 - "$1" "$2" <<'PY'
import plistlib, sys
path, key = sys.argv[1], sys.argv[2]
with open(path, 'rb') as fh: d = plistlib.load(fh)
if key in d:
    del d[key]
    with open(path, 'wb') as fh: plistlib.dump(d, fh)
    print(f"removed {key} from {path}")
PY
}
strip_key ios/App/App/App.entitlements com.apple.developer.associated-domains
if [ "$STRIP_NFC" = 1 ]; then
  strip_key ios/App/App/App.entitlements com.apple.developer.nfc.readersession.formats
fi

# Nothing of the old ids may be left in what gets compiled.
if grep -rnE 'ch\.opengym\.app|ch\.duartesantos\.opengym' capacitor.config.json ios/App ios/ci \
     --include='*.swift' --include='*.plist' --include='*.entitlements' --include='*.pbxproj' \
     --include='*.rb' --include='*.json' 2>/dev/null | grep -v '/Pods/'; then
  echo "old identifiers still present (above)" >&2; exit 1
fi
echo "done: $APP_NAME ($BUNDLE_ID)"
