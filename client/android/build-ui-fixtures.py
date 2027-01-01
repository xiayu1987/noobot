# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
import os
import tempfile
from pathlib import Path
from subprocess import run
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
SDK = Path(os.environ['ANDROID_HOME'])
TOOLS = SDK / 'build-tools/37.0.0'
PLATFORM = SDK / 'platforms/android-37.0/android.jar'
OUTPUT = ROOT / 'build/ui-fixtures'
OUTPUT.mkdir(parents=True, exist_ok=True)


def execute(*args):
    run([str(arg) for arg in args], check=True)


with tempfile.TemporaryDirectory(prefix='noobot-ui-fixtures-') as temporary:
    stage = Path(temporary)
    key = stage / 'test.jks'
    execute('keytool', '-genkeypair', '-keystore', key, '-alias', 'fixture',
            '-storepass', 'android', '-keypass', 'android', '-dname', 'CN=Noobot UI Fixture',
            '-keyalg', 'RSA', '-validity', '2', '-noprompt')
    for variant in ('a', 'b', 'observer'):
        package = f'org.noobot.uifixture.{variant}'
        observer = variant == 'observer'
        source = ROOT / 'test-fixtures/ui' / ('Observer.java' if observer else 'Probe.java')
        work = stage / variant
        work.mkdir()
        classes = work / 'classes'
        classes.mkdir()
        dex = work / 'dex'
        dex.mkdir()
        manifest = work / 'AndroidManifest.xml'
        component = (f'<instrumentation android:name="org.noobot.uifixture.Observer" '
                     f'android:targetPackage="{package}"/>' if observer else '')
        activity = ('' if observer else '<activity android:name="org.noobot.uifixture.Probe" '
                    'android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN"/>'
                    '<category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity>')
        manifest.write_text(
            '<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
            f'package="{package}"><uses-sdk android:minSdkVersion="31" android:targetSdkVersion="35"/>'
            f'{component}<application android:debuggable="true" android:label="Noobot fixture {variant}" '
            f'android:theme="@android:style/Theme.Material.Light.NoActionBar">{activity}</application></manifest>',
            encoding='utf-8')
        execute('javac', '-source', '17', '-target', '17', '-classpath', PLATFORM,
                '-d', classes, source)
        execute(TOOLS / 'd8', '--lib', PLATFORM, '--min-api', '31', '--output', dex,
                *sorted(classes.rglob('*.class')))
        base = work / 'base.apk'
        execute(TOOLS / 'aapt2', 'link', '-I', PLATFORM, '--manifest', manifest, '-o', base)
        with ZipFile(base, 'a') as archive:
            archive.write(dex / 'classes.dex', 'classes.dex')
        aligned = work / 'aligned.apk'
        execute(TOOLS / 'zipalign', '-p', '4', base, aligned)
        execute(TOOLS / 'apksigner', 'sign', '--ks', key, '--ks-key-alias', 'fixture',
                '--ks-pass', 'pass:android', '--key-pass', 'pass:android',
                '--out', OUTPUT / f'{variant}.apk', aligned)
        print(OUTPUT / f'{variant}.apk')
