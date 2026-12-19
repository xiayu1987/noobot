#!/usr/bin/env python3
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Run the isolated debug Agent fixture with one tagged printf review."""
import argparse
import os
from pathlib import Path
import re
import secrets
import subprocess
import time
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent
SDK = os.environ.get('ANDROID_HOME')
ADB = os.environ.get('ADB') or (str(Path(SDK) / 'platform-tools/adb') if SDK else 'adb')
PACKAGE, SERIAL = subprocess.check_output([
    'node', '--input-type=module', '-e',
    'import {appId, invoke} from "./device-tools.mjs"; console.log(appId, invoke("get-serialno"));'
], cwd=ROOT, text=True, timeout=30).split()
if not PACKAGE.startswith('dev.noobot.mobile.'):
    raise RuntimeError('Automated review requires an isolated application ID')
ACTIVITY = PACKAGE + '/dev.noobot.mobile.AdbActivity'


def shell(*args):
    return subprocess.check_output([ADB, '-s', SERIAL, 'shell', *args], text=True, timeout=15)


def focused():
    return any('mCurrentFocus=' in line and ACTIVITY + '}' in line
               for line in shell('dumpsys', 'window', '|', 'grep', 'mCurrentFocus').splitlines())


def labels():
    if not focused():
        raise RuntimeError(f'Expected {PACKAGE} ADB Shell page in foreground')
    xml = shell('p=$(mktemp /data/local/tmp/noobot.XXXXXX) || exit 1; '
                'trap \'rm -f "$p"\' EXIT; uiautomator dump "$p" >/dev/null && cat "$p"')
    return [(n.get('text'), n.get('bounds')) for n in ElementTree.fromstring(xml).iter('node')
            if n.get('package') == PACKAGE and n.get('text')]


def review(rows, marker):
    buttons = [bounds for text, bounds in rows if text in ('仅执行一次', 'Run once')]
    if not buttons:
        return None
    if len(buttons) != 1 or [text for text, _ in rows].count('printf ' + marker) != 1:
        raise RuntimeError('Unexpected review, no action taken')
    left, top, right, bottom = map(int, re.findall(r'\d+', buttons[0]))
    return str((left + right) // 2), str((top + bottom) // 2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('provider', choices=['android', 'ubuntu', 'termux'])
    provider = parser.parse_args().provider
    marker = 'noobot-agent-' + secrets.token_hex(16)
    initial = labels()
    if review(initial, marker) or not any(text in ('ADB Shell 已连接', 'ADB Shell connected')
                                         for text, _ in initial):
        raise RuntimeError('Expected an idle connected test device')
    env = dict(os.environ, ANDROID_SERIAL=SERIAL, NOOBOT_VERIFY_ADB_PROBE=marker, NOOBOT_VERIFY_NATIVE='1')
    child = subprocess.Popen(['node', 'verify-agent.mjs', provider, 'adb'], cwd=ROOT, env=env)
    try:
        deadline = time.monotonic() + 180
        while child.poll() is None and time.monotonic() < deadline:
            point = review(labels(), marker)
            if point and review(labels(), marker) == point and focused() and child.poll() is None:
                shell('input', 'tap', *point)
                print(f'Reviewed one tagged printf in {PACKAGE}', flush=True)
                raise SystemExit(child.wait(timeout=240))
        raise RuntimeError('No matching automated review completed')
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=10)


if __name__ == '__main__':
    main()
