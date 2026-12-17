#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
t=$(cd "$1" && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
cd "$src/../.."
test -f client/noobot-chat/dist/index.html
mkdir -p "$out/assets"
python3 client/android/pack.py "$out/assets/runtime.zip"
cd "$out"
export PATH="$t/android-15:$t/tools/usr/lib/llvm-19/bin:$PATH" LD_LIBRARY_PATH="$t/tools/usr/lib/x86_64-linux-gnu"
mkdir -p lib/arm64-v8a classes headers dex
cp "$t/bin/arm64-v8a/libnode.so" lib/arm64-v8a/
node_headers=${NODE_HEADERS:-$(node -p 'require("path").resolve(process.execPath,"../../include/node")')}
clang --target=aarch64-linux-android31 -ffreestanding -isystem "$t/android-15/renderscript/clang-include" -I"$node_headers" -fPIC -c "$src/publish.c" -o publish.o
ld.lld -shared -z max-page-size=16384 -o publish.node publish.o -Llib/arm64-v8a -lnode
python3 - <<'PY'
import zipfile
with zipfile.ZipFile('assets/runtime.zip','a') as z:
    z.write('publish.node','platform-compatibility/src/publish.node')
PY
unzip -p "$t/react.aar" jni/arm64-v8a/libc++_shared.so >lib/arm64-v8a/libc++_shared.so
touch headers/stdio.h
echo 'typedef __builtin_va_list va_list;' >headers/stdarg.h
clang --target=aarch64-linux-android31 -nostdinc -Iheaders -I"$t" -fPIC -c "$src/bridge.c" -o bridge.o
ld.lld -shared -z max-page-size=16384 -o lib/arm64-v8a/libbridge.so bridge.o -Llib/arm64-v8a -lnode
jar=$t/android-35/android.jar
java -jar "$t/ecj.jar" -8 -proc:none -bootclasspath "$jar:$t/android-15/core-lambda-stubs.jar" -d classes "$src/Main.java"
d8 --min-api 31 --lib "$jar" --output dex classes/dev/noobot/mobile/*.class
aapt2 link -I "$jar" --manifest "$src/AndroidManifest.xml" -A assets -o base.apk
python3 - <<'PY'
import glob,zipfile
with zipfile.ZipFile('base.apk','a',zipfile.ZIP_DEFLATED,compresslevel=1) as z:
 for f in glob.glob('lib/*/*.so'):z.write(f)
 z.write('dex/classes.dex','classes.dex')
PY
zipalign -f 4 base.apk aligned.apk
apksigner sign --ks "$t/debug.jks" --ks-pass pass:android --out Noobot.apk aligned.apk
apksigner verify Noobot.apk
