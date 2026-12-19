# Android runtime assets and execution status

## Upgrade verification

Build with `./gradlew -PnoobotApplicationIdSuffix=.upgradecheck assembleDebug`, install that disposable build and complete setup with test data only. From the repository root run `npm run test:android-upgrade`. Keep the matching APK and metadata together (`NOOBOT_ANDROID_APK_METADATA` selects the metadata). The check verifies the installed APK digest and requires untouched default runtime parameters. It stops only the upgrade test package, stages a version 4 fixture and an invalid user configuration, then verifies HTTP availability, deferred publication, retry and a stable subsequent restart. A failed check retains the disposable package for inspection. Never point it at real user data.

The Service owns configuration, model and workspace migrations. A validated snapshot with a deferred commit is read-only until restart. Invalid global identity or unsupported input requires explicit maintenance, not replacement with a new profile. Retired session formats follow the [session storage policy](../../docs/session-storage-architecture.md); retained sources must not be moved into the active tree.

## Execution environments

Select Android, Termux or Ubuntu as the primary execution environment. ADB Shell is an independent device capability. Connecting or disconnecting it preserves the selection. Enter pairing codes only through the Noobot notification. Upgrades migrate the legacy `adb` selection to `android` and retain the pairing identity.

Run `node verify-capabilities.mjs <android|termux|ubuntu> <online|offline>` for the selected environment and the expected ADB connection state. Use `node verify-agent.mjs <android|termux|ubuntu> adb` to include a confirmed device command in an Agent test.

Set the standard ADB environment variable `ANDROID_SERIAL` when multiple connections are present, using the target serial from `adb devices`. Device verification resolves that target once and pins both synchronous commands and streamed probes to the same serial. An ambiguous or unidentified target fails before verification starts. Installed APK checks use the application ID and artifact from the selected build metadata, so use an initialized debug variant for tests that require the chat page. First-run setup has no chat WebView.

The Gradle build prepares the pinned Node.js 24.20.0 Android ARM64 runtime in `runtime-assets` by default. Before native configuration and packaging, `prepare-runtime.py` validates the archive SHA-256 and runtime metadata, reusing or repairing the local archive cache as needed.

To use a custom runtime asset directory, set `NOOBOT_ANDROID_RUNTIME_HOME` or pass `-PnoobotAndroidRuntimeHome=<directory>`. The directory must provide `arm64-v8a/libnode.so`, `include/node/node_api.h`, and the Node headers required by the native launcher. The runtime must be Android ARM64 and compatible with the app's minimum API level.

Build with the Gradle wrapper after installing Android SDK platform 35, NDK 27.3.13750724, CMake 3.22.1, Python 3, and the frontend distribution at `client/noobot-chat/dist`. The tested build used JDK 17.

For a full debug build, set `NOOBOT_UBUNTU_HOME` to the resource directory containing `ubuntu.sha256.sig` and the files listed in `ubuntu.sha256`. Set `NOOBOT_UBUNTU_PUBLIC_KEY` to the trusted Ed25519 DER public key. Relative paths resolve from `client/android/app`. Run `npm run check:android` from the repository root. With both variables unset Gradle builds a lite APK; verify it with `npm run check:android-package -- --profile lite` after `npm run check:android-native`.

Node.js is built from upstream source in the separate private [Android Node repository](https://github.com/xiayu1987/android-node), located alongside Noobot. APK builds use the release and SHA-256 pinned in `prepare-runtime.py`. Authenticate GitHub CLI on the build host with access to that repository. Credentials remain on the host. Node.js compilation is independent of APK builds. Upgrades require explicitly updating the release and checksum in `prepare-runtime.py` after validation.

On Linux, `prepare-search.py` separately downloads checksum-pinned Termux ARM64 ripgrep 16.0.0 and PCRE2 10.50 packages, removes their Termux library search paths, checks ELF architecture and 16 KiB alignment, and stages the binaries and license notices. Install `dpkg-deb` and `patchelf` on the build host. This reuses Termux build artifacts without invoking the Termux application. These search binaries are separate from the Android Node release.

See [Android execution status](ANDROID_EXECUTION_STATUS.md) for verified implementation, device-test scope, known limitations, and remaining work. In particular, the documented GPT-6.2-Sol and process-recovery tests do not imply that the latest APK has passed a continuous 30-minute locked-screen test or unattended service-restart test.
