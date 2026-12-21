# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Shared Android release cache and host tool invocation."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

RESOURCES = json.loads(Path(__file__).with_name('resources.lock.json').read_bytes())
REPOSITORY = RESOURCES['repository']


def digest(path: Path) -> str:
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def pinned_archive(release: str, asset: str, sha256: str) -> Path:
    root = Path(os.environ.get('XDG_CACHE_HOME') or Path.home() / '.cache')
    directory = root / 'noobot/android' / sha256
    directory.mkdir(parents=True, exist_ok=True)
    archive = directory / asset
    if archive.is_file() and digest(archive) == sha256:
        return archive
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        partial = Path(temp) / asset
        print(f'Fetching {REPOSITORY}@{release}/{asset}', flush=True)
        subprocess.run([
            'gh', 'release', 'download', release, '--repo', REPOSITORY,
            '--pattern', asset, '--output', str(partial),
        ], check=True, timeout=300)
        if digest(partial) != sha256:
            raise RuntimeError(f'SHA-256 mismatch for {asset}')
        partial.replace(archive)
    return archive


def run_posix_tool(tool, *arguments):
    command = [tool]
    if os.name == 'nt':
        command = ['wsl', '-d', 'Debian', '--exec', tool]
    for argument in arguments:
        if isinstance(argument, Path):
            argument = argument.resolve().as_posix()
            if os.name == 'nt':
                argument = subprocess.check_output(
                    ['wsl', '-d', 'Debian', '--exec', 'wslpath', '-a', argument],
                    text=True, timeout=30,
                ).strip()
        command.append(str(argument))
    return subprocess.run(command, check=True, timeout=120)


def ndk_tool(ndk, tool):
    host = {'win32': 'windows-x86_64', 'darwin': 'darwin-x86_64', 'linux': 'linux-x86_64'}[sys.platform]
    executable = tool + ('.exe' if os.name == 'nt' else '')
    path = ndk / 'toolchains/llvm/prebuilt' / host / 'bin' / executable
    if not path.is_file():
        raise FileNotFoundError(path)
    return path
