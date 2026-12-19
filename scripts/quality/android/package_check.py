# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
import argparse
import hashlib
import json
import re
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[3] / 'client/android'
ABI = 'lib/arm64-v8a/'


def unique_entries(archive):
    names = archive.namelist()
    if len(names) != len(set(names)):
        raise ValueError('Duplicate archive entries')


def require(archive, name):
    if name not in archive.NameToInfo or not archive.getinfo(name).file_size:
        raise ValueError(f'Missing or empty: {name}')


def verify_runtime(runtime):
    unique_entries(runtime)
    if 'first-run.html' in runtime.NameToInfo:
        raise ValueError('Obsolete HTML onboarding page')
    for name in ('links.json', 'web/index.html', 'platform-compatibility/src/publish.node',
                 'node_modules/fs-native-extensions/prebuilds/android-arm64/fs-native-extensions.node',
                 'service/config/global.config.example.json', 'service/app-runtime.js',
                 'agent-proxy/src/server/main.js'):
        require(runtime, name)
    links = json.loads(runtime.read('links.json'))
    repo = ROOT.parents[1]
    for folder in json.loads((repo / 'package.json').read_bytes())['workspaces']:
        if folder.startswith('client/'):
            continue
        manifest = f'{folder}/package.json'
        require(runtime, manifest)
        if links[json.loads(runtime.read(manifest))['name']] != folder:
            raise ValueError(f'Invalid workspace link: {folder}')
    entries = {name: ROOT / name for name in ('start.cjs', 'first-run.mjs')}
    for path in (repo / 'agent/src/tools/execution/runtime').glob('*.js'):
        entries[path.relative_to(repo).as_posix()] = path
    for name, path in entries.items():
        require(runtime, name)
        if runtime.read(name) != path.read_bytes():
            raise ValueError(f'Stale runtime entry: {name}')


def verify(apk, profile):
    with ZipFile(apk) as package:
        unique_entries(package)
        require(package, 'assets/RIPGREP-LICENSE')
        for library in ('bridge', 'node', 'noobot_node', 'noobot_rg', 'pcre2-8', 'c++_shared', 'noobot_adb_pairing'):
            require(package, f'{ABI}lib{library}.so')
        for entry in package.namelist():
            if entry.endswith('/libspake2.so') or (re.fullmatch(r'classes\d*\.dex', entry)
                    and b'io/github/muntashirakon/crypto/spake2/' in package.read(entry)):
                raise ValueError(f'Legacy SPAKE2 component in {entry}')
        notices = package.read('assets/adb-notices.json')
        if notices != (ROOT / 'app/src/main/assets/adb-notices.json').read_bytes():
            raise ValueError('Stale ADB notices')
        if 'boringssl' not in json.loads(notices)['sourceSHA256']:
            raise ValueError('Missing BoringSSL attribution')
        for name in ('AndroidManifest.xml', 'classes.dex', 'assets/runtime.zip', 'assets/termux-init.sh'):
            require(package, name)
        if package.read('assets/termux-init.sh') != (ROOT / 'app/src/main/assets/termux-init.sh').read_bytes():
            raise ValueError('Stale Termux initializer')
        with package.open('assets/runtime.zip') as stream, ZipFile(stream) as runtime:
            verify_runtime(runtime)
        spec = json.loads((ROOT / 'ubuntu-resources.json').read_text())
        base = spec['asset']
        marker = spec['marker']
        pending = {*spec['libraries'], spec['archive']}
        pins = {}
        for line in (ROOT / 'ubuntu.sha256').read_text().splitlines():
            if not re.fullmatch(r'[0-9a-f]{64}\s+\S+', line):
                raise ValueError('Invalid Ubuntu digest entry')
            digest, name = line.split()
            if name not in pending:
                raise ValueError(f'Unexpected or duplicate Ubuntu resource: {name}')
            pending.remove(name)
            pins[base if name == spec['archive'] else name] = digest
        if pending:
            raise ValueError(f'Missing Ubuntu resources: {sorted(pending)}')
        if spec['archive'] in package.namelist():
            raise ValueError('Unmapped Ubuntu archive')
        if profile == 'lite':
            if set(package.namelist()).intersection([*pins, marker]):
                raise ValueError('Unexpected Ubuntu resources in lite APK')
            return
        require(package, marker)
        if package.read(marker) != pins[base].encode('ascii'):
            raise ValueError('Incorrect Ubuntu digest marker')
        for name, digest in pins.items():
            require(package, name)
            with package.open(name) as stream:
                if hashlib.file_digest(stream, 'sha256').hexdigest() != digest:
                    raise ValueError(f'Ubuntu digest mismatch: {name}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('apk', nargs='?', type=Path, default=ROOT / 'app/build/outputs/apk/debug/app-debug.apk')
    parser.add_argument('--profile', choices=['full', 'lite'], default='full')
    args = parser.parse_args()
    verify(args.apk, args.profile)
    print(f'Android {args.profile} resources verified: {args.apk}')
