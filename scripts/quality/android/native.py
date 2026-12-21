# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
import json
import os
import sys
from pathlib import Path
from shutil import which
from subprocess import run

ROOT = Path(__file__).resolve().parents[3] / 'client/android'
tools = {name: which(name) for name in ('ruff', 'shellcheck', 'detekt', 'clang-tidy', 'java', 'node')}
missing = [name for name, path in tools.items() if not path]
if missing:
    raise SystemExit('Missing Android quality tools: ' + ', '.join(missing))
gradle = ROOT / ('gradlew.bat' if os.name == 'nt' else 'gradlew')
repo = ROOT.parents[1]
listing = run([tools['node'], 'scripts/quality/android/inventory.mjs'], cwd=repo,
              check=True, capture_output=True, text=True)
files = [repo / name for name in json.loads(listing.stdout)]


def select(*extensions):
    selected = [path for path in files if path.suffix in extensions]
    if not selected:
        raise SystemExit(f'Empty Android analysis scope: {extensions}')
    return selected


commands = [
    [sys.executable, '-m', 'unittest', 'test_build_tools'],
    [tools['ruff'], 'check', *select('.py')],
    *[[tools['shellcheck'], '-x', path] if path.read_bytes().startswith(b'#!') else
      [tools['shellcheck'], '-x', '-s', 'bash', path] for path in select('.sh')],
    [tools['detekt'], '--input', ','.join(map(str, select('.kt', '.kts')))],
    [gradle, f'-PnoobotPython={sys.executable}', ':app:lintDebug', ':app:testDebugUnitTest', ':app:assembleDebug'],
]
for command in commands:
    run(command, cwd=ROOT, check=True)
databases = list((ROOT / 'app/.cxx/Debug').glob('*/arm64-v8a/compile_commands.json'))
if len(databases) != 1:
    raise SystemExit('Expected one Debug arm64-v8a compilation database. Use a clean build directory.')
run([tools['clang-tidy'], '--warnings-as-errors=*', '-p', databases[0].parent,
     *select('.c', '.cpp')], cwd=ROOT, check=True)
