#!/bin/zsh
# Run by launchd every 5 minutes. Takes the sync token from the Keychain and passes it on stdin.
DIR="${0:A:h}"
source "$DIR/config"
security find-generic-password -s family-dashboard-reminders-sync -a sync -w 2>/dev/null \
  | "$DIR/reminders-sync" "$SUPABASE_URL" "$SUPABASE_KEY" "$@"
