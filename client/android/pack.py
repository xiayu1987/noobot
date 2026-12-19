# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

def manifest(p):
    return json.loads((p/'package.json').read_text(encoding='utf-8'))

roots = [Path(p) for p in manifest(Path('.'))['workspaces'] if not p.startswith('client/')]
links = {manifest(p)['name']:p.as_posix() for p in roots}
seen = set()
def dependencies(p):
    pkg = manifest(p)
    required = set(pkg.get('dependencies', {}))
    required.update({'@mozilla/readability','jsdom'}.intersection(pkg.get('optionalDependencies', {})))
    for name in required:
        if name in links:
            continue
        for parent in [p, *p.parents]:
            dep = parent/'node_modules'/name
            if (dep/'package.json').is_file():
                break
        else:
            raise RuntimeError((p,name))
        if dep in seen:
            continue
        seen.add(dep)
        dependencies(dep)

def files(root):
    for base, dirs, names in os.walk(root):
        dirs[:] = sorted(name for name in dirs if name not in ('node_modules','.git','test','__tests__'))
        for name in sorted(names):
            source = Path(base)/name
            if not source.is_symlink() and source.suffix not in ('.node','.map','.exe','.dll','.so','.dylib'):
                yield source

for p in roots:
    dependencies(p)
with zipfile.ZipFile(sys.argv[1], 'w') as archive:
    def write_entry(name, content):
        entry = zipfile.ZipInfo(Path(name).as_posix())
        archive.writestr(entry, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=2)

    sources = subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z','--',*roots,'user-template']).decode().split('\0')
    for name in sorted(sources):
        if name and Path(name).is_file() and not any(part in '/'+name for part in ('/__tests__/','/tests/','/docs/','.test.','/examples/')):
            write_entry(name, Path(name).read_bytes())
    for dep in sorted(seen):
        for source in files(dep):
            write_entry(source, source.read_bytes())
    for source in files('client/noobot-chat/dist'):
        write_entry(Path('web')/source.relative_to('client/noobot-chat/dist'), source.read_bytes())
    addon = 'node_modules/fs-native-extensions/prebuilds/android-arm64/fs-native-extensions.node'
    output = Path(sys.argv[1]).parent.parent/'lock.node'
    if os.name == 'nt':
        def wsl_path(p):
            return subprocess.check_output(['wsl','-d','Debian','--exec','wslpath','-a',Path(p).resolve().as_posix()],text=True).strip()
        subprocess.run(['wsl','-d','Debian','--exec','patchelf','--add-needed','libnode.so','--output',wsl_path(output),wsl_path(addon)],check=True)
    else:
        subprocess.run(['patchelf','--add-needed','libnode.so','--output',output,addon],check=True)
    write_entry(addon, output.read_bytes())
    write_entry('shared/publish.node', Path(sys.argv[2]).read_bytes())
    write_entry('links.json', json.dumps(links, sort_keys=True))
    for name in ('start.cjs', 'first-run.mjs', 'startup.mjs', 'startup-contract.json'):
        write_entry(name, (Path('client/android')/name).read_bytes())
