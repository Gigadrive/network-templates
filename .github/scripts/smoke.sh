#!/usr/bin/env bash
# Waits for a started app to answer, then fails unless its first page answers without a server
# error. A redirect to a sign-in page counts as working. On failure it prints the app's log.
#
# Usage: smoke.sh <url> <log file>
set -euo pipefail

url=$1
log=$2

for _ in $(seq 1 90); do
  status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$url" || true)
  if [[ $status != 000 ]]; then
    echo "$url answered $status"
    if ((status >= 200 && status < 400)); then
      exit 0
    fi
    break
  fi
  sleep 1
done

echo "::error::$url did not answer with a working page (last status: ${status:-none})"
echo "--- app log"
cat "$log" || true
exit 1
