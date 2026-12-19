#!/usr/bin/env python3
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Prepare pinned Android ripgrep and PCRE2 independently of the Node runtime."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request

PACKAGES = (
    ("r/ripgrep/ripgrep_16.0.0_aarch64.deb", "b24d44fd66baf62aeee78c12fabe9dcac6424add0daa271645312d4276be9f59"),
    ("p/pcre2/pcre2_10.50_aarch64.deb", "969ac071b689f7b18aff3443270be8ad87d10c55378de7d0acae86399fb292ee"),
)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: prepare-search.py <runtime-root> <cache-dir> <ndk-root>")
    runtime, cache, ndk = (Path(arg).resolve() for arg in sys.argv[1:])
    cache.mkdir(parents=True, exist_ok=True)
    tools = ndk / "toolchains/llvm/prebuilt/linux-x86_64/bin"
    with tempfile.TemporaryDirectory(prefix="noobot-search-") as temporary:
        stage = Path(temporary)
        for relative, expected in PACKAGES:
            archive = cache / Path(relative).name
            if not archive.is_file() or digest(archive) != expected:
                partial = archive.with_suffix(".part")
                try:
                    with urllib.request.urlopen("https://packages.termux.dev/apt/termux-main/pool/main/" + relative, timeout=120) as source, partial.open("wb") as target:
                        shutil.copyfileobj(source, target)
                    if digest(partial) != expected:
                        raise RuntimeError("Search package SHA-256 mismatch")
                    partial.replace(archive)
                finally:
                    partial.unlink(missing_ok=True)
            subprocess.run(["dpkg-deb", "-x", str(archive), str(stage)], check=True)
        prefix = stage / "data/data/com.termux/files/usr"
        destination = runtime / "arm64-v8a"
        destination.mkdir(parents=True, exist_ok=True)
        for source, name in ((prefix / "bin/rg", "libnoobot_rg.so"), (prefix / "lib/libpcre2-8.so", "libpcre2-8.so")):
            prepared = stage / name
            shutil.copyfile(source, prepared)
            is_rg = name == "libnoobot_rg.so"
            options = ["--set-rpath", "$ORIGIN"] if is_rg else ["--remove-rpath"]
            subprocess.run(["patchelf", *options, str(prepared)], check=True)
            elf = subprocess.check_output([str(tools / "llvm-readelf"), "-h", "-l", "-d", "-W", str(prepared)], text=True)
            paths = [line.split("[")[-1].strip("] ") for line in elf.splitlines() if "(RUNPATH)" in line]
            if paths != (["$ORIGIN"] if is_rg else []):
                raise RuntimeError("Unexpected library search path in " + name)
            if "AArch64" not in elf or any(item in elf for item in ("RPATH", "TEXTREL", "libc.so.6")):
                raise RuntimeError("Incompatible search binary " + name)
            loads = [line.split() for line in elf.splitlines() if line.strip().startswith("LOAD ")]
            if not loads or any(int(fields[-1], 16) < 16384 or (int(fields[1], 16) - int(fields[2], 16)) % 16384 for fields in loads):
                raise RuntimeError("Search binary lacks 16 KiB alignment " + name)
            shutil.copyfile(prepared, destination / name)
        notices = []
        for package in ("ripgrep", "pcre2"):
            for notice in sorted((prefix / "share/doc" / package).glob("copyright*")):
                notices.append(package + " / " + notice.name + "\n\n" + notice.read_text())
        if len(notices) < 3:
            raise RuntimeError("Missing search package licenses")
        (runtime / "RIPGREP-LICENSE").write_text("\n\n".join(notices), encoding="utf-8")
    print("Verified Android ARM64 ripgrep 16.0.0 and PCRE2 10.50")


if __name__ == "__main__":
    main()
