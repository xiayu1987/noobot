#!/usr/bin/env bash
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
set -eu
cd "$(dirname "$0")"
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT

command() {
  if [[ $* == '-v node' && $scenario == fresh && ! -f $HOME/installed ]]; then return 1; fi
  builtin command "$@"
}
pkg() { [[ $* == 'install -y nodejs' ]] && touch "$HOME/installed"; }
node() {
  [[ $scenario != fresh || -f $HOME/installed ]] || return 127
  if [[ $scenario == unknown ]]; then echo 'unexpected failure' >&2; return 1; fi
  if [[ $scenario != healthy && $scenario != fresh && ! -f $HOME/repaired ]]; then
    echo "CANNOT LINK EXECUTABLE \"node\": $scenario" >&2
    return 1
  fi
  echo v26.15.1
}
apt-get() {
  echo "$*" >> "$HOME/apt.log"
  if [[ $1 == update ]]; then return 0; fi
  [[ $* == *'--no-remove openssl libc++' ]] || return 2
  if [[ $scenario == *offline ]]; then return 1; fi
  if [[ $scenario != *broken ]]; then touch "$HOME/repaired"; fi
}
termux-reload-settings() { touch "$HOME/reloaded"; }

for scenario in fresh healthy 'library libcrypto.so.4 not found' 'cannot locate symbol _ZNSt6__ndk1' 'libssl.so offline' 'libc++.so broken' unknown; do
  HOME=$(mktemp -d "$root/case.XXXXXX")
  export HOME
  mkdir "$HOME/.termux"
  properties_path=$HOME/.termux/termux.properties
  printf 'existing=true\nallow-external-apps=false' > "$properties_path"
  cp "$properties_path" "$HOME/original"
  set +e
  (source app/src/main/assets/termux-init.sh) > "$HOME/output" 2>&1
  result=$?
  set -e
  case $scenario in
    unknown|*offline|*broken)
      [[ $result != 0 && ! -e $HOME/reloaded ]]
      cmp "$properties_path" "$HOME/original" ;;
    *)
      [[ $result == 0 && -f $HOME/reloaded ]]
      printf 'existing=true\nallow-external-apps = true\n' | cmp - "$properties_path" ;;
  esac
  case $scenario in
    healthy|fresh|unknown) [[ ! -e $HOME/apt.log ]] ;;
    *) [[ $(wc -l < "$HOME/apt.log") == 2 ]] ;;
  esac
  echo "PASS: $scenario"
done
