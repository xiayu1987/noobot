#!/usr/bin/env python3
"""Fetch and verify the pinned Android ARM64 Node.js runtime before CMake configures."""
import hashlib
import json
import os
import shutil
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path, PurePosixPath

VERSION = "24.20.0"
ASSET = f"libnode_android_arm64.tar.gz"
SHA256 = "c11b570621a67cadc718bc42376d9482a09336159b3dc5bcb43cc9634a12a97f"
BASE = f"https://github.com/lakutata/libnode/releases/download/v{VERSION}"


def download(url: str, destination: Path) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "Noobot-Android-Build"})
    with urllib.request.urlopen(request, timeout=60) as response, destination.open("wb") as output:
        shutil.copyfileobj(response, output)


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
    archive = cache_dir / f"node-{VERSION}-{ASSET}"
    if not archive.is_file() or digest(archive) != SHA256:
        partial = archive.with_suffix(archive.suffix + ".part")
        partial.unlink(missing_ok=True)
        try:
            download(f"{BASE}/{ASSET}", partial)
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
                or metadata.get("abi") != "arm64-v8a" or metadata.get("arch") != "arm64"):
            raise RuntimeError("Runtime metadata does not match pinned Node.js Android ARM64 target")
        required = [extracted / "lib" / "libnode.so", extracted / "include" / "node" / "node_api.h"]
        if any(not path.is_file() for path in required):
            raise RuntimeError("Verified Node.js archive is missing required library or headers")
        # Preserve separately managed ripgrep and license assets in runtimeRoot.
        runtime_root.mkdir(parents=True, exist_ok=True)
        shutil.copytree(extracted / "include", runtime_root / "include", dirs_exist_ok=True)
        (runtime_root / "arm64-v8a").mkdir(parents=True, exist_ok=True)
        shutil.copy2(required[0], runtime_root / "arm64-v8a" / "libnode.so")
        shutil.copy2(extracted / "libnode.json", runtime_root / "libnode.json")
    print(f"Verified Node.js {VERSION} Android arm64 runtime ({SHA256}) at {runtime_root}")


if __name__ == "__main__":
    main()
