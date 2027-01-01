# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Regenerate Android ADB notices from reviewed source archives and BC license."""
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

from pairing_crypto import DIGEST, REVISION

root = Path(__file__).resolve().parent
archives = root / 'build/adb-compliance'
digests = {
    'libadb': '8cdb9b909991ab96da211b293175357345c9d727a22221f36b8d573da7bb1de8',
    'boringssl': DIGEST,
    'conscrypt': '541aabaf6e1e5ccc51bff541fc63bacacc08c1a2510730ec83c47e82b762fa9d',
}
parts = ['''Noobot Android wireless debugging components
libadb-android 3.1.1 (Apache 2.0 option, with individual notices below),
modified by Noobot for TLS authentication, privacy and BoringSSL pairing in prepare-adb.py.
Conscrypt Android 2.10.0 (Apache 2.0) and Bouncy Castle bcprov-jdk15to18 1.87.
''', 'BoringSSL libcrypto (SPAKE2) ' + REVISION]
for name, digest in digests.items():
    path = archives / (name + '.zip')
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(path)
    with ZipFile(path) as source:
        copyrights = set()
        for entry in sorted(source.namelist()):
            relative = entry.split('/', 1)[-1]
            if name == 'boringssl' and relative not in ('LICENSE', 'NOTICE'):
                continue
            if relative in ('COPYING', 'NOTICE', 'LICENSE') or relative.lower().startswith('licenses/'):
                parts.extend([entry, source.read(entry).decode()])
            elif entry.endswith(('.java', '.c', '.cpp', '.h', '.kt')):
                for line in source.read(entry).decode(errors='replace').splitlines()[:35]:
                    if 'copyright' in line.lower() and any(ch.isdigit() for ch in line):
                        copyrights.add(line.strip(' /*\t'))
        parts.extend(sorted(copyrights))
bc = Path(sys.argv[1])
if hashlib.sha256(bc.read_bytes()).hexdigest() != '0f1ae1e90adbdf1804f53c5bd3b5e43085ae367c0bd82f1035911a810d9e796d':
    raise ValueError(bc)
parts.append(subprocess.check_output(['java', '-cp', str(bc), 'org.bouncycastle.LICENSE']).decode())
notice = {'sourceSHA256': digests, 'notices': parts}
(root / 'app/src/main/assets/adb-notices.json').write_text(
    json.dumps(notice, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
