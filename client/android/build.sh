#!/bin/sh
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
set -eu
src=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
cd "$src"
if [ "$#" -eq 0 ]; then
    set -- assembleDebug
fi
exec ./gradlew --console=plain "$@"
