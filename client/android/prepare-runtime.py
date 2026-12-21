#!/usr/bin/env python3
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Fetch and verify the pinned Android ARM64 Node.js runtime before CMake configures."""
import json
import shutil
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

from build_tools import RESOURCES, digest, pinned_archive

NODE = RESOURCES['node']
VERSION = NODE['version']
RELEASE = NODE['release']
SHA256 = NODE['sha256']


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: prepare-runtime.py <runtime-root>|--prefetch")
    archive = pinned_archive(RELEASE, NODE['asset'], SHA256)
    if sys.argv[1] == '--prefetch':
        return
    runtime_root = Path(sys.argv[1]).resolve()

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
