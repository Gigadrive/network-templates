#!/usr/bin/env bash
# Writes a template's env file for CI from its .env.example, the way a reader's first local run
# does: every value stays as the example has it, and an empty password or signing secret gets a
# throwaway value so the app starts. Platform keys (GIGADRIVE_*, AI_GATEWAY_*) stay empty, as they
# are on a machine with no deploy yet.
#
# Usage: ci-env.sh <template directory> <env file name>
set -euo pipefail

dir=$1
target=$2
example="$dir/.env.example"

if [[ ! -f $example ]]; then
  touch "$dir/$target"
  exit 0
fi

while IFS= read -r line || [[ -n $line ]]; do
  if [[ $line =~ ^([A-Z0-9_]+)=$ ]]; then
    name=${BASH_REMATCH[1]}
    if [[ $name =~ (PASSWORD|_SECRET)$ && ! $name =~ ^(GIGADRIVE_|AI_GATEWAY_) ]]; then
      line="$name=ci-$(openssl rand -hex 16)"
    fi
  fi
  printf '%s\n' "$line"
done <"$example" >"$dir/$target"
