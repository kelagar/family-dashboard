#!/bin/zsh
# Installs the reminders sync (every 5 minutes) on this Mac. Safe to re-run.
#   ./install.sh               build, install and start the job (keeps the existing sync token)
#   ./install.sh --new-token   also make a new sync token; prints only its SHA-256 hash, which
#                              goes into private.sync_tokens (see supabase/004_reminders.sql)
set -euo pipefail
SRC="${0:A:h}"
REPO="${SRC:h:h}"
DEST="$HOME/Library/Application Support/FamilyDashboard"
PLIST="$HOME/Library/LaunchAgents/dashboard.family.reminders-sync.plist"
mkdir -p "$DEST" "$HOME/Library/Logs/FamilyDashboard"

swiftc -O -swift-version 5 -o "$DEST/reminders-sync" "$SRC/RemindersSync.swift" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$SRC/Info.plist"
codesign --force --sign - --identifier dashboard.family.reminders-sync "$DEST/reminders-sync"
cp "$SRC/run.sh" "$DEST/run.sh"; chmod 755 "$DEST/run.sh"

# Public values only (the same ones the website uses).
url=$(sed -n "s/^export const SUPABASE_URL = '\(.*\)';/\1/p" "$REPO/app/config.js")
key=$(sed -n "s/^export const SUPABASE_KEY = '\(.*\)';/\1/p" "$REPO/app/config.js")
printf 'SUPABASE_URL=%q\nSUPABASE_KEY=%q\n' "$url" "$key" > "$DEST/config"

if [[ "${1:-}" == "--new-token" ]] || ! security find-generic-password -s family-dashboard-reminders-sync -a sync >/dev/null 2>&1; then
  token=$(openssl rand -hex 32)
  security add-generic-password -U -s family-dashboard-reminders-sync -a sync -T /usr/bin/security -w "$token"
  echo "New sync token saved in the Keychain. Its SHA-256 hash (safe to share):"
  printf %s "$token" | shasum -a 256 | cut -d' ' -f1
  unset token
fi

sed "s|__HOME__|$HOME|g" "$SRC/dashboard.family.reminders-sync.plist" > "$PLIST"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed. Runs every 5 minutes and at login. Log: ~/Library/Logs/FamilyDashboard/reminders-sync.log"
