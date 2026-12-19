# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
import hashlib
from pathlib import Path
import sys
import tempfile
from urllib.request import urlopen
from zipfile import ZipFile

REVISION = 'f825229291043d674fffa6bad2086ebdc2a0b936'
DIGEST = 'b97790fc3bd777aabfa4130028f9652b5f1f279e26fd4132f25678a2f81dbd69'


def prepare(target):
    if target.resolve() != Path(__file__).resolve().parent / 'app/build/generated/boringssl' or target.is_symlink():
        raise ValueError('Unexpected BoringSSL output directory')
    archive = Path(__file__).resolve().parent / 'build/adb-compliance/boringssl.zip'
    archive.parent.mkdir(parents=True, exist_ok=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as stage:
        if not archive.exists() or hashlib.sha256(archive.read_bytes()).hexdigest() != DIGEST:
            with urlopen('https://codeload.github.com/google/boringssl/zip/' + REVISION, timeout=120) as response:
                data = response.read()
            if hashlib.sha256(data).hexdigest() != DIGEST:
                raise ValueError('Unexpected BoringSSL archive')
            download = Path(stage) / 'download.zip'
            download.write_bytes(data)
            download.replace(archive)
        with ZipFile(archive) as source:
            source.extractall(stage)
        if target.exists():
            target.rename(Path(stage) / 'previous')
        (Path(stage) / ('boringssl-' + REVISION)).rename(target)


if __name__ == '__main__':
    prepare(Path(sys.argv[1]))
