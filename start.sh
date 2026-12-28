#!/bin/sh
set -eu
cd "$(dirname "$0")"
command -v node >/dev/null || { echo '请安装 Node.js 24+ 和 Python 3'; exit 1; }
exec node install.js "$@"
