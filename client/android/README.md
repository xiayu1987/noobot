# Android runtime assets and execution status

## Upgrade verification

Build with `./gradlew -PnoobotApplicationIdSuffix=.upgradecheck assembleDebug`, install that disposable build and complete setup with test data only. From the repository root run `npm run test:android-upgrade`. Keep the matching APK and metadata together (`NOOBOT_ANDROID_APK_METADATA` selects the metadata). The check verifies the installed APK digest and requires untouched default runtime parameters. It stops only the upgrade test package, stages a version 4 fixture and an invalid user configuration, then verifies HTTP availability, deferred publication, retry and a stable subsequent restart. A failed check retains the disposable package for inspection. Never point it at real user data.

The Service owns configuration, model and workspace migrations. A validated snapshot with a deferred commit is read-only until restart. Invalid global identity or unsupported input requires explicit maintenance, not replacement with a new profile. Retired session formats follow the [session storage policy](../../docs/session-storage-architecture.md); retained sources must not be moved into the active tree.

## Execution environments

Select Android, Termux or Ubuntu as the primary execution environment. ADB Shell is an independent device capability. Connecting or disconnecting it preserves the selection. Enter pairing codes only through the Noobot notification. Upgrades migrate the legacy `adb` selection to `android` and retain the pairing identity.

### Android accessibility (local testing)

Under device extensions enable Noobot accessibility in Android settings. Add up to 32 non-sensitive test packages per batch (comma, Chinese comma or whitespace separated), or use the multi-app picker. Select capability categories: `read`, `nodes`, `text`, `gestures`, `system`, `capture`, `assistive`. Only the first three are selected by default. Choose five-minute access or persistent consent until revoked. Old grants without categories require renewed consent, never automatic expansion. Persistent consent is per app and category, not permanent approval of every action. Screen off or disconnect invalidates active sessions, snapshots, event cursors and action approvals. Persistent apps resume in a new session after unlock or service reconnection; temporary apps do not. Stop persists a pause across reconnection and app restarts until explicit resume. Revoke selected apps or clear all grants. Android or vendor policy may disable the service; persistent consent does not promise uninterrupted execution. Changing scope invalidates prior sessions and snapshots. Only host administrators with active grants get `execute_android_accessibility`; no old-name alias or ADB fallback is registered. Visible labels and approved window screenshots may reach the model and chat history.

For non-sensitive test apps, choose once or approve typing, scrolling and selected navigation clicks for this app and conversation turn (five minutes maximum). Missing turn identity, unrecognized clicks, gestures, global actions and screenshots require individual review. Labels cannot guarantee a control is safe.

The public tool accepts only `script_body` (an async JavaScript function body) and optional JSON object `arguments`. Scripts access the injected `android` SDK and `args`; for example, `return await android.snapshot();`. Query `help --tools --name execute_android_accessibility` and its capability manuals for exact SDK signatures. `android.capabilities()` reports actual device conditions. Page/node handles bind to the current execution and become stale after a new snapshot or successful mutation. Unique selectors reject ambiguous matches. Every device call still checks the current session and category grant; failed or unknown native operations remain fatal even when guest code catches their errors. No public `operation` entry, old-parameter compatibility branch or ADB fallback exists.

QuickJS/WASM runs scripts with bounded CPU, memory, wall time, device-call count and output size, without host filesystem, network, Shell or module access. The shared [script contract](../../execution-isolation-protocol/ANDROID_ACCESSIBILITY_SCRIPT.md) owns execution and capture-publication semantics; the internal native contract continues to own operation parameters. Results distinguish accepted actions, verified state and unknown outcomes; device actions are never automatically replayed or rolled back.

Capture requires separate approval, Android 14+ and a non-sensitive authorized window without editable nodes; no full-display fallback exists. Capture bytes never enter the guest: scripts receive metadata, while the trusted tool publishes attachments through the existing session artifact channel. Failure, cancellation or revocation before publication admission discards staged bytes. Admission is an irreversible commit boundary: later cancellation/revocation does not retract historical attachments or hide their actual publication receipts. `artifactPublication` is the publication authority, including unconfirmed statuses handled by existing artifact recovery. See [the capability matrix and acceptance evidence](ANDROID_UI_STATUS.md) for device coverage and limitations.

Run `node verify-capabilities.mjs <android|termux|ubuntu> <online|offline>` for the selected environment and the expected ADB connection state. Use `node verify-agent.mjs <android|termux|ubuntu> adb` to include a confirmed device command in an Agent test.

Set the standard ADB environment variable `ANDROID_SERIAL` when multiple connections are present, using the target serial from `adb devices`. Device verification resolves that target once and pins both synchronous commands and streamed probes to the same serial. An ambiguous or unidentified target fails before verification starts. Installed APK checks use the application ID and artifact from the selected build metadata, so use an initialized debug variant for tests that require the chat page. First-run setup has no chat WebView.

The Gradle build prepares the pinned Node.js 24.20.0 Android ARM64 runtime in `runtime-assets` by default. Before native configuration and packaging, `prepare-runtime.py` validates the archive SHA-256 and runtime metadata, reusing or repairing the local archive cache as needed.

To use a custom runtime asset directory, set `NOOBOT_ANDROID_RUNTIME_HOME` or pass `-PnoobotAndroidRuntimeHome=<directory>`. The directory must provide `arm64-v8a/libnode.so`, `include/node/node_api.h`, and the Node headers required by the native launcher. The runtime must be Android ARM64 and compatible with the app's minimum API level.

Build with the Gradle wrapper after installing Android SDK platform 35, NDK 27.3.13750724, CMake 3.22.1, Python 3, and the frontend distribution at `client/noobot-chat/dist`. The tested build used JDK 17.

On Windows, install `dpkg-deb` and `patchelf` in the default WSL distribution. The build uses that distribution for both path conversion and tool execution.

Full is the default for Debug and Release. On a new Linux host install Python 3.12+, GitHub CLI, `dpkg` and `patchelf` alongside the Android toolchain. Authenticate `gh auth login` with Contents: read on `xiayu1987/android-resource` or supply a read-only `GH_TOKEN`. From the repository root:

```sh
npm ci
npm run -w client/noobot-chat build
client/android/build.sh assembleDebug
```

`assembleDebug` and `assembleRelease` check the resulting APK against the selected profile. Use `client/android/build.sh -PnoobotProfile=lite assembleDebug` to explicitly omit Ubuntu (Node is still required). Invalid profiles, missing downloads and failed checks stop the build. Run `npm run check:android` for the full quality gate.

Both pinned archives are cached by SHA-256 under `${XDG_CACHE_HOME:-$HOME/.cache}/noobot/android/`, outside Gradle clean. Each build checks the archive digest and downloads only missing or corrupt archives. For disconnected access to these two assets, prefetch with `python3 client/android/prepare-runtime.py --prefetch` and `python3 client/android/prepare-ubuntu.py --prefetch` under the build account. Other dependencies may still require network access. `resources.lock.json` pins the repository, releases, assets and hashes. `ubuntu-resources.json` defines the APK mapping and independent trusted Ed25519 public key. Review any change to `ubuntu.sha256` against the signed build manifest.

## GitHub Release Assets

Protect `v*` tags against unauthorized creation or changes. In repository Settings → Environments, restrict both environments below to release tags only. Require approval for signing. Do not use repository-wide signing secrets.

- `android-build`: secret `ANDROID_RESOURCE_READ_TOKEN` (Contents: read only for `xiayu1987/android-resource`), scoped to prefetch only. Package only `ubuntu.sha256.sig` and the five paths in `ubuntu.sha256`, relative to the ZIP root. Never include a private key. Gradle verifies the signed, tracked manifest and file hashes. Missing resources fail the release rather than publishing Lite.
- `android-release`: secrets `ANDROID_KEYSTORE_BASE64` (single-line Base64 of the permanent keystore), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. Variable `ANDROID_CERT_SHA256`: SHA-256 of the signing certificate, 64 hex digits without colons. Verify against your previous release and keep an offline backup. Never use a debug or lab key. The signing runner does not check out or run project code.

The root `package.json` version must be a stable `major.minor.patch` (minor and patch ≤ 999; Android code `major*1000000 + minor*1000 + patch` within 1…2100000000). Include `.github/release-notes/v<version>.md` before tagging. Push `v<version>` to run all platforms. For manual dispatch select that same tag as the workflow ref and input, e.g. `gh workflow run release-assets.yml --ref v4.5.7 -f tag=v4.5.7`. The tag must contain this workflow. To retry only a failed Android job, rerun failed jobs on the original run.

For a local unsigned full build, run from the repository root after installing dependencies and building the frontend:

```sh
client/android/build.sh testReleaseUnitTest assembleRelease
npm run check:android-package -- client/android/app/build/outputs/apk/release/app-release-unsigned.apk --profile full
```

After publishing, download the APK and matching `.sha256` together. Run `sha256sum -c Noobot-<version>-android-arm64.apk.sha256` and `apksigner verify --print-certs Noobot-<version>-android-arm64.apk`; compare the certificate digest to the independently recorded fingerprint.

The APK consumes published archives, not a checkout of the resource producer. When moving releases, preserve the original tag embedded in `libnode.json`. Verify both downloads from an empty cache before switching the repository in `resources.lock.json`. Never change pins to work around a digest mismatch.

On Linux, `prepare-search.py` separately downloads checksum-pinned Termux ARM64 ripgrep 16.0.0 and PCRE2 10.50 packages, removes their Termux library search paths, checks ELF architecture and 16 KiB alignment, and stages the binaries and license notices. Install `dpkg-deb` and `patchelf` on the build host. This reuses Termux build artifacts without invoking the Termux application. These search binaries are separate from the Android Node release.

See [Android execution status](ANDROID_EXECUTION_STATUS.md) for verified implementation, device-test scope, known limitations, and remaining work. In particular, the documented GPT-6.2-Sol and process-recovery tests do not imply that the latest APK has passed a continuous 30-minute locked-screen test or unattended service-restart test.
