#!/usr/bin/env bash
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT

noobot_import_runtime_environment() {
  local assignments assignment
  assignments="$("$@")" || return
  [[ -n "$assignments" ]] || return 1
  while IFS= read -r assignment; do
    export "$assignment" || return
  done <<< "$assignments"
}
