# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Invoke POSIX build tools with explicit host path translation."""
import os
import subprocess
import sys
from pathlib import Path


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
