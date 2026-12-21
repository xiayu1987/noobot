# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Verify host tool selection, path translation and failure propagation."""
import hashlib
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import build_tools


class ReleaseCacheTest(unittest.TestCase):
    def setUp(self):
        cache = tempfile.TemporaryDirectory()
        self.addCleanup(cache.cleanup)
        environment = patch.dict(os.environ, XDG_CACHE_HOME=cache.name)
        environment.start()
        self.addCleanup(environment.stop)
        self.pin = hashlib.sha256(b'verified').hexdigest()
        self.directory = Path(cache.name) / 'noobot/android' / self.pin

    def fetch(self):
        return build_tools.pinned_archive('v1', 'ubuntu.zip', self.pin)

    @patch('build_tools.subprocess.run')
    def test_cold_warm_and_corrupt_cache(self, run):
        run.side_effect = lambda args, **kwargs: Path(args[-1]).write_bytes(b'verified')
        archive = self.fetch()
        self.assertEqual(archive, self.directory / 'ubuntu.zip')
        self.assertEqual(self.fetch().read_bytes(), b'verified')
        run.assert_called_once()
        archive.write_bytes(b'corrupt')
        self.assertEqual(self.fetch().read_bytes(), b'verified')
        self.assertEqual(run.call_count, 2)

    @patch('build_tools.subprocess.run')
    def test_bad_download_or_denied_access_never_publishes(self, run):
        run.side_effect = lambda args, **kwargs: Path(args[-1]).write_bytes(b'bad')
        with self.assertRaisesRegex(RuntimeError, 'SHA-256 mismatch'):
            self.fetch()
        run.side_effect = subprocess.CalledProcessError(1, 'gh')
        with self.assertRaises(subprocess.CalledProcessError):
            self.fetch()
        self.assertEqual(list(self.directory.iterdir()), [])


class BuildToolsTest(unittest.TestCase):
    def test_posix_paths_and_literal_options(self):
        target = Path('path with spaces/search.so')
        with patch.object(build_tools, 'os', SimpleNamespace(name='posix')), \
                patch.object(build_tools.subprocess, 'run') as run:
            build_tools.run_posix_tool('patchelf', '--set-rpath', '$ORIGIN', target)
        run.assert_called_once_with(
            ['patchelf', '--set-rpath', '$ORIGIN', target.resolve().as_posix()],
            check=True, timeout=120,
        )

    def test_windows_translates_only_paths_and_uses_the_existing_wsl_distribution(self):
        archive, destination = Path('package.deb'), Path('directory with spaces')
        with patch.object(build_tools, 'os', SimpleNamespace(name='nt')), \
                patch.object(build_tools.subprocess, 'check_output',
                             side_effect=['/mnt/d/package.deb\n', '/mnt/d/directory with spaces\n']) as translate, \
                patch.object(build_tools.subprocess, 'run') as run:
            build_tools.run_posix_tool('dpkg-deb', '-x', archive, destination)
        self.assertEqual(translate.call_count, 2)
        self.assertEqual(translate.call_args_list[0].args[0],
                         ['wsl', '-d', 'Debian', '--exec', 'wslpath', '-a', archive.resolve().as_posix()])
        run.assert_called_once_with(
            ['wsl', '-d', 'Debian', '--exec', 'dpkg-deb', '-x',
             '/mnt/d/package.deb', '/mnt/d/directory with spaces'],
            check=True, timeout=120,
        )

    def test_tool_failure_propagates_without_retry_or_host_fallback(self):
        error = subprocess.CalledProcessError(1, 'patchelf')
        with patch.object(build_tools, 'os', SimpleNamespace(name='nt')), \
                patch.object(build_tools.subprocess, 'run', side_effect=error) as run, \
                self.assertRaises(subprocess.CalledProcessError) as caught:
            build_tools.run_posix_tool('patchelf', '--version')
        self.assertIs(caught.exception, error)
        run.assert_called_once()

    def test_ndk_tool_matches_each_supported_host(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for platform, name, host, suffix in (
                ('win32', 'nt', 'windows-x86_64', '.exe'),
                ('darwin', 'posix', 'darwin-x86_64', ''),
                ('linux', 'posix', 'linux-x86_64', ''),
            ):
                expected = root / 'toolchains/llvm/prebuilt' / host / 'bin' / ('llvm-readelf' + suffix)
                expected.parent.mkdir(parents=True)
                expected.touch()
                with self.subTest(platform=platform), \
                        patch.object(build_tools, 'os', SimpleNamespace(name=name)), \
                        patch.object(build_tools.sys, 'platform', platform):
                    self.assertEqual(build_tools.ndk_tool(root, 'llvm-readelf'), expected)

    def test_missing_ndk_tool_is_an_error(self):
        with tempfile.TemporaryDirectory() as temporary, self.assertRaises(FileNotFoundError):
            build_tools.ndk_tool(Path(temporary), 'llvm-readelf')


if __name__ == '__main__':
    unittest.main()
