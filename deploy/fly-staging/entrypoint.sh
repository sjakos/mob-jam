#!/bin/sh
set -eu
umask 077
if ! mountpoint -q /data; then
  echo 'A persistent volume must be mounted at /data.' >&2
  exit 1
fi
install -d -m 0700 -o node -g node /data/workspace
export MOB_WORKSPACE_IDENTITY_MODE=social-pilot
export MOB_WORKSPACE_TEST_LOOPBACK=0
exec gosu node node src/workspace-host.js
