# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
(
set -eu
umask 077
cd "$HOME"
mkdir -p .termux
file=.termux/termux.properties
if [ -L "$file" ] || { [ -e "$file" ] && [ ! -f "$file" ]; }; then echo 'Check termux.properties file type'; exit 1; fi
command -v bash >/dev/null || pkg install -y bash
command -v node >/dev/null || pkg install -y nodejs
bash --version >/dev/null
if ! version=$(node --version 2>&1); then
  case "$version" in
    *'CANNOT LINK EXECUTABLE'*libcrypto.so*|*'CANNOT LINK EXECUTABLE'*libssl.so*|*'CANNOT LINK EXECUTABLE'*__ndk1*|*'CANNOT LINK EXECUTABLE'*libc++.so*)
      echo 'Repairing Termux Node.js dependencies (OpenSSL and libc++)...'
      apt-get update
      apt-get -o Dpkg::Options::=--force-confold install -y --no-remove openssl libc++
      version=$(node --version) || exit 1
      ;;
    *) printf '%s\n' "$version" >&2; exit 1 ;;
  esac
fi
printf '%s\n' "$version"
tmp=$(mktemp "$file.XXXXXX")
trap 'rm -f "$tmp"' EXIT
if [ -f "$file" ]; then sed -E '/^[[:space:]]*allow-external-apps([[:space:]:=]|$)/d' "$file" > "$tmp"; fi
if [ -s "$tmp" ] && [ -n "$(tail -c 1 "$tmp")" ]; then echo >> "$tmp"; fi
echo 'allow-external-apps = true' >> "$tmp"
mv "$tmp" "$file"
termux-reload-settings
echo 'Termux ready. Return to Noobot.'
)
