# Android runtime assets and execution status

The Gradle build prepares the pinned Node.js 24.20.0 Android ARM64 runtime in `runtime-assets` by default. Before native configuration and packaging, `prepare-runtime.py` validates the archive SHA-256 and runtime metadata, reusing or repairing the local archive cache as needed.

To use a custom runtime asset directory, set `NOOBOT_ANDROID_RUNTIME_HOME` or pass `-PnoobotAndroidRuntimeHome=<directory>`. The directory must provide `arm64-v8a/libnode.so`, `include/node/node_api.h`, and the Node headers required by the native launcher. The runtime must be Android ARM64 and compatible with the app's minimum API level.

Build with the Gradle wrapper after installing Android SDK platform 35, NDK 27.3.13750724, CMake 3.22.1, Python 3, and the frontend distribution at `client/noobot-chat/dist`. The tested build used JDK 17.

The runtime is currently a pinned, checksum-verified prebuilt asset. This build does **not** yet compile libnode from upstream source or automatically discover and upgrade to a newer upstream release.

See [Android execution status](ANDROID_EXECUTION_STATUS.md) for verified implementation, device-test scope, known limitations, and remaining work. In particular, the documented GPT-6.2-Sol and process-recovery tests do not imply that the latest APK has passed a continuous 30-minute locked-screen test or unattended service-restart test.
