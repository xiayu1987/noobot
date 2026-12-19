#!/usr/bin/env python3
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Fetch and verify the pinned Android ARM64 Node.js runtime before CMake configures."""
import hashlib
import json
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

VERSION = "24.20.0"
ASSET = "libnode_android_arm64.tar.gz"
SHA256 = "a8f7e1929ed71170a054dc9dfc38f6cea8b36fcaf21b0049c3f11bbed9e0076d"
REPOSITORY = "xiayu1987/android-node"
RELEASE = "v24.20.0-android.2"


def download(destination: Path) -> None:
    subprocess.run([
        "gh", "release", "download", RELEASE, "--repo", REPOSITORY,
        "--pattern", ASSET, "--output", str(destination),
    ], check=True, timeout=300)


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: prepare-runtime.py <runtime-root> <cache-dir>")
    runtime_root, cache_dir = map(lambda item: Path(item).resolve(), sys.argv[1:])
    cache_dir.mkdir(parents=True, exist_ok=True)
    archive = cache_dir / f"node-{RELEASE}-{ASSET}"
    if not archive.is_file() or digest(archive) != SHA256:
        partial = archive.with_suffix(archive.suffix + ".part")
        partial.unlink(missing_ok=True)
        try:
            download(partial)
            if digest(partial) != SHA256:
                raise RuntimeError(f"SHA-256 mismatch for {ASSET}; refusing unverified runtime")
            partial.replace(archive)
        finally:
            partial.unlink(missing_ok=True)
    if digest(archive) != SHA256:
        raise RuntimeError("Cached Node.js runtime archive failed SHA-256 verification")

    with tempfile.TemporaryDirectory(prefix="noobot-node-runtime-") as temp_name:
        temp = Path(temp_name)
        with tarfile.open(archive, "r:gz") as bundle:
            members = bundle.getmembers()
            for member in members:
                name = PurePosixPath(member.name)
                if name.is_absolute() or ".." in name.parts or not (name.parts and name.parts[0] == "libnode_android_arm64"):
                    raise RuntimeError(f"Unsafe path in runtime archive: {member.name}")
                if not (member.isfile() or member.isdir()):
                    raise RuntimeError(f"Unsupported entry in runtime archive: {member.name}")
            bundle.extractall(temp, members=members, filter="data")
        extracted = temp / "libnode_android_arm64"
        metadata = json.loads((extracted / "libnode.json").read_text(encoding="utf-8"))
        if (metadata.get("version") != VERSION or metadata.get("platform") != "android"
                or metadata.get("abi") != "arm64-v8a" or metadata.get("arch") != "arm64"
                or metadata.get("release") != RELEASE or metadata.get("minApi") != 31
                or metadata.get("source") != "nodejs.org"):
            raise RuntimeError("Runtime metadata does not match pinned Node.js Android ARM64 target")
        required = [extracted / "lib" / "libnode.so", extracted / "include" / "node" / "node_api.h"]
        if any(not path.is_file() for path in required):
            raise RuntimeError("Verified Node.js archive is missing required library or headers")
        for path in required:
            relative = path.relative_to(extracted).as_posix()
            if digest(path) != metadata.get("files", {}).get(relative):
                raise RuntimeError(f"Runtime file checksum mismatch: {relative}")
        runtime_root.mkdir(parents=True, exist_ok=True)
        shutil.copytree(extracted / "include", runtime_root / "include", dirs_exist_ok=True)
        (runtime_root / "arm64-v8a").mkdir(parents=True, exist_ok=True)
        shutil.copy2(required[0], runtime_root / "arm64-v8a" / "libnode.so")
        shutil.copy2(extracted / "libnode.json", runtime_root / "libnode.json")
        shutil.copy2(extracted / "NODE-LICENSE", runtime_root / "NODE-LICENSE")
    print(f"Verified Node.js {VERSION} Android arm64 runtime ({SHA256}) at {runtime_root}")


if __name__ == "__main__":
    main()
