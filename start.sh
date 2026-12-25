#!/bin/sh
# Hosts often attach storage owned by root. Fix that, then run the app without root rights.
set -e
mkdir -p /data/tides
chown -R hrw:hrw /data
exec setpriv --reuid=hrw --regid=hrw --init-groups --no-new-privs python -m hrw
