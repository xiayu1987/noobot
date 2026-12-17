"""Run from the repo root. Preserve ESM package scopes and workspace links."""
import json, os, subprocess, sys, zipfile
from pathlib import Path

def manifest(p):
    return json.loads((p/'package.json').read_text(encoding='utf-8'))

roots = [Path(p) for p in manifest(Path('.'))['workspaces'] if not p.startswith('client/')]
links = {manifest(p)['name']:p.as_posix() for p in roots}
seen = set()
def dependencies(p):
    pkg = manifest(p)
    required = set(pkg.get('dependencies', {}))
    # Agent imports these at module load, not only when invoking web tools.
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
        dirs[:] = [d for d in dirs if d not in ('node_modules','.git','test','__tests__')]
        for n in names:
            p = Path(base)/n
            if not p.is_symlink() and p.suffix not in ('.node','.map','.exe','.dll','.so','.dylib'):
                yield p

for p in roots:
    dependencies(p)
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED,compresslevel=2) as z:
    for f in subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z','--',*roots,'user-template']).decode().split('\0'):
        if f and Path(f).is_file() and not any(x in '/'+f for x in ('/__tests__/','/tests/','/docs/','.test.','/examples/')):
            z.write(f)
    for dep in sorted(seen):
        for f in files(dep):
            z.write(f)
    for f in files('client/noobot-chat/dist'):
        z.write(f,Path('web')/f.relative_to('client/noobot-chat/dist'))
    # Android resolves libuv through explicit DT_NEEDED edges, not the host process.
    addon = 'node_modules/fs-native-extensions/prebuilds/android-arm64/fs-native-extensions.node'
    output = Path(sys.argv[1]).parent.parent/'lock.node'
    if os.name == 'nt':
        def wsl_path(p):
            return subprocess.check_output(['wsl','-d','Debian','--exec','wslpath','-a',Path(p).resolve().as_posix()],text=True).strip()
        subprocess.run(['wsl','-d','Debian','--exec','patchelf','--add-needed','libnode.so','--output',wsl_path(output),wsl_path(addon)],check=True)
    else:
        subprocess.run(['patchelf','--add-needed','libnode.so','--output',output,addon],check=True)
    z.write(output,addon)
    z.writestr('links.json',json.dumps(links))
    z.write('client/android/start.cjs','start.cjs')
