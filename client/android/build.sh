#!/bin/sh
set -eu
src=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$src"
if [ "$#" -eq 0 ]; then
    set -- assembleDebug
fi
exec ./gradlew --console=plain "$@"
