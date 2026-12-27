#!/bin/sh
set -eu
cd "$(dirname "$0")"
printf '\nTopology Studio: open http://127.0.0.1:3146 after READY. Ctrl+C stops the server.\n\n'
exec node scripts/serve.mjs
