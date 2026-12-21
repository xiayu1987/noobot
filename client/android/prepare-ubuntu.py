#!/usr/bin/env python3
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Unpack only pinned Ubuntu inputs; Gradle verifies the signed manifest before staging."""
import json
import shutil
import sys
from pathlib import Path
from zipfile import ZipFile

from build_tools import RESOURCES, pinned_archive


def main():
    if len(sys.argv) != 2:
        raise SystemExit('usage: prepare-ubuntu.py <temporary-directory>|--prefetch')
    spec = json.loads(Path(__file__).with_name('ubuntu-resources.json').read_bytes())
    archive = pinned_archive(**RESOURCES['proot-ubuntu'])
    if sys.argv[1] == '--prefetch':
        return
    root = Path(sys.argv[1]).resolve()
    expected = [spec['archive'], *spec['libraries'], 'ubuntu.sha256.sig']
    with ZipFile(archive) as bundle:
        if sorted(bundle.namelist()) != sorted(expected):
            raise ValueError('Unexpected, missing or duplicate Ubuntu ZIP entry')
        for name in expected:
            target = (root / name).resolve()
            target.relative_to(root)
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(name) as source, target.open('xb') as output:
                shutil.copyfileobj(source, output)


if __name__ == '__main__':
    main()
