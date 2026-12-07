#!/usr/bin/env bash
# The AOT cache's training run, inside the image build (see Dockerfile): start the app, sign in,
# use the board and the API the way a visitor and a script would, and stop it. The JRE image has no
# curl, so requests go through bash's /dev/tcp. The database and the password are throwaway ones,
# and nothing from this run stays in the image except app.aot.
set -euo pipefail

export PORT=8080 ADMIN_PASSWORD=training API_TOKEN=training GIGADRIVE_DATABASE_MAIN_URL=file:/tmp/training.db

# The cache records each jar's modification time and is ignored at start-up if one differs.
# Gigadrive Network sets every file's time to 0 (1 January 1970) when it turns the image into the
# Function's file system, so the jars get that time here too, before the cache records it.
find /app -exec touch -h -d @0 {} +

# The JVM flags match the CMD in the Dockerfile, so the cache fits the runtime. -Xlog:aot=error
# hides a warning for each class the cache skips: Spring ships some classes twice, for older and
# newer Java versions, and the cache keeps one copy.
java -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:AOTCacheOutput=app.aot -Xlog:aot=error -jar app.jar &
app=$!

# request METHOD PATH [HEADERS] [BODY]: prints the whole response, and its status line to the build log.
request() {
  local headers=${3:-} body=${4:-} response
  exec 3<>/dev/tcp/127.0.0.1/8080
  printf '%s %s HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n%sContent-Length: %s\r\n\r\n%s' \
    "$1" "$2" "$headers" "${#body}" "$body" >&3
  response=$(cat <&3)
  exec 3<&-
  echo "training: $1 $2 -> $(head -1 <<<"$response" | tr -d '\r')" >&2
  printf '%s' "$response"
}

for _ in $(seq 1 120); do
  (exec 3<>/dev/tcp/127.0.0.1/8080) 2>/dev/null && break
  sleep 0.5
done

login=$(request GET /login)
csrf_cookie=$(grep -o 'tasks_csrf=[^;]*' <<<"$login" | head -1)
csrf=$(grep -o 'name="_csrf" value="[^"]*"' <<<"$login" | head -1 | sed 's/.*value="//; s/"$//')
form=$'Content-Type: application/x-www-form-urlencoded\r\n'
signed_in=$(request POST /login "${form}Cookie: $csrf_cookie"$'\r\n' "_csrf=$csrf&password=training")
cookies="Cookie: $csrf_cookie; $(grep -o 'tasks_session=[^;]*' <<<"$signed_in")"$'\r\n'

api=$'Authorization: Bearer training\r\n'
for _ in 1 2 3; do
  request GET / "$cookies" > /dev/null
  request POST /tasks "$form$cookies" "_csrf=$csrf&title=Training&assignee=Ada&priority=high&due=2030-01-01" > /dev/null
  request GET / "$cookies" > /dev/null
  request GET /tasks/1 "$cookies" > /dev/null
  request POST /tasks/1/move "$form$cookies" "_csrf=$csrf&status=doing" > /dev/null
  request POST /api/tasks "${api}Content-Type: application/json"$'\r\n' '{"title":"Training","due":"2030-01-01"}' > /dev/null
  request PATCH /api/tasks/2 "${api}Content-Type: application/json"$'\r\n' '{"status":"done"}' > /dev/null
  request GET /api/tasks "$api" > /dev/null
done

kill -TERM "$app"
wait "$app" || true
rm -f /tmp/training.db
test -s app.aot
