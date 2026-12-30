# Android accessibility implementation and verification

## Scope

`execute_android_accessibility` accepts only `script_body` and optional JSON-object `arguments`. An isolated QuickJS/WASM guest receives `android` and `args`, not Node.js, files, network, Shell or ADB. The old public operation parameters and tool-name alias are not accepted. The Android service and execution bridge share the `:runtime` process. Host-administrator policy, an active per-app/category grant and matching device session are required. `execution-isolation-protocol/src/android-accessibility-script.js` owns SDK mappings and execution limits; `android-accessibility-contract.json` owns the internal operations and generates native field tables. See `execution-isolation-protocol/ANDROID_ACCESSIBILITY_SCRIPT.md` for execution and artifact commit semantics.

| Category  | Implemented operations                                                                                                          | Conditions                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| read      | capabilities, launchApp, snapshot, windows, events, wait                                                                        | Authorized apps only. Verified foreground launch and bounded event metadata without retained text.              |
| nodes     | click, longClick, scroll, focus, clearFocus, accessibilityFocus, clearAccessibilityFocus, showOnScreen, setProgress, nodeAction | Node must advertise support; accessibility focus requires touch exploration; custom actions accept no arguments |
| text      | setText, selectText, moveText                                                                                                   | Editable/selectable nodes and supported movement granularities                                                  |
| gestures  | tap, swipe, gesture                                                                                                             | Node-relative or normalized authorized-window strokes; at most four strokes, 32 points per stroke, ten seconds  |
| system    | globalAction, back, home                                                                                                        | Must appear in available system actions; full-display screenshot action excluded                                |
| capture   | screenshot                                                                                                                      | API 34+, non-sensitive window without editable nodes; no display fallback                                       |
| assistive | magnification, softKeyboard                                                                                                     | Device controller may reject changes                                                                            |

Not implemented: shell/file access, cross-window gestures, cross-request continued strokes, key/fingerprint collection or argument-bearing custom actions. These are explicit capability limits, not silently emulated fallbacks. Sensitive nodes are redacted and cannot be action targets; sensitive ancestors/windows restrict gestures and capture. Noobot authorization surfaces remain isolated. An accepted action is not automatically a verified target-state change.

## Consent

- App consent supports multiple packages, either entered together or selected in the native multi-choice picker. Launcher visibility is declared without `QUERY_ALL_PACKAGES`.
- Granting consent never launches an app. Basic access (`read`) covers opening and reading the selected apps for active temporary and persistent grants. A successful launch discards old handles and binds subsequent script reads to that package. Capability discovery works from outside the granted apps.
- Temporary grants last five minutes. Persistent consent stores per-app categories until explicit revocation. Adding either kind preserves other apps. Read is required for snapshots. Nodes and text are also selected by default. Other categories require explicit selection. Old unclassified grants never acquire capabilities automatically and require renewed consent.
- App consent and operation confirmation are independent. The agent assesses each step against `safeConfirm` and `safeConfirmLevel`. When required, desktop and phone share one request; only the first valid decision can authorize that step. Decisions are not cached across steps. Waiting for confirmation pauses the script budget, not the interaction deadline.
- Screen-off and service disconnection invalidate active sessions and snapshots. Persistent consent resumes with a new session after unlock/reconnection unless paused. Temporary grants do not survive those events.
- Stop clears the set of apps enabled for automatic restoration, including when the service is disconnected. Only explicit persistent authorization or resume enables the selected apps. Temporary grants never change this set. After a temporary override expires, any enabled persistent grant for the same app applies again. Remembered apps without an enablement record require explicit resume.
- Individual revocation retains other apps. Revoke-all clears consent. Android and vendor policy may disable the service; persistent consent is not a promise of uninterrupted availability.

The device reports below predate app launch and target binding. Device verification of those changes requires rebuilding and installing the launcher-enabled UI fixtures and the isolated debug APK, then running `tests/accessibility/verify-ui.mjs` and `tests/accessibility/verify-accessibility-script.mjs`.

## Review verification on 2026-12-29

- Confirmed behavior: active `read` access includes app launch. No separate launch category or additional launch prompt is required.
- Host regression: 126 tests passed using `scripts/run-with-isolated-tmp.mjs` for the accessibility tool/script tests, help CLI tests and Android coverage tests. Snapshot fixtures now report package identity independently of the expected target; missing and malformed package identities are rejected before creating handles.
- Native verification: 48 Android unit tests, `lintDebug` and `assembleDebug` passed with `-PnoobotApplicationIdSuffix=.reviewcheck`. Launcher-enabled UI fixture APKs were rebuilt successfully.
- Related ESLint, Android source/contracts, execution-isolation protocol boundary, complexity, effective-line and diff-whitespace checks passed.
- Device acceptance remains **pending**, not passed. The new isolated APK installed successfully on PJZ110, but the existing `org.noobot.uifixture.a` had no resolvable MAIN/LAUNCHER activity. Confirmation to replace that old fixture and enable the new package's accessibility service timed out. Neither the old fixture nor the existing Noobot package was replaced, and no system permission was bypassed. The newly installed `dev.noobot.mobile.reviewcheck` package was removed after the check.

## Script-interface acceptance on 2026-12-27

Device: OPD2413, API 36; isolated package `dev.noobot.mobile.uicheck`. Final tested APK SHA-256: `4831debb1c36f629436a637c8c2e683bc87679b85adda6f1e06061598cf69175`. The normal Noobot package was not replaced or cleared. No commit or release was performed.

| Check                                                        | Evidence under `client/android/`                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host regression, 89/89                                       | `build/accessibility-final-host.log`: SDK/native mapping, handles, cancellation, revocation, CPU/memory bounds, in-flight drain, native failures, artifact commit boundaries, Worker bootstrap/listener failure cleanup, and all seven public help groups                                                  |
| Protocol regression, 27/27                                   | `build/accessibility-final-protocol.log`                                                                                                                                                                                                                                                                   |
| Repository quality, 52/52                                    | `build/accessibility-quality-final.log`; no increased baselines or new exemptions                                                                                                                                                                                                                          |
| Android native quality and package                           | `build/accessibility-native-script-final.log`: source guard and 19 tests, Python, Ruff, ShellCheck, Detekt, lint, 37 unit tests, build, clang-tidy and package check; isolated build in `build/accessibility-isolated-script-final.log`, package recheck in `build/accessibility-package-script-final.log` |
| Real-device script checks, 8/8                               | `build/accessibility-script-verification-b28ae949-d3cd-4918-a274-1e921edee8de/report.json`; session withdrawal during event wait returns unknown, without publishing captured output                                                                                                                       |
| Full device regression, 40/40                                | `build/ui-verification-de0e4a00-22a0-4fed-bc31-098c3d5669a9/report.json`, finished 13:02:07 UTC                                                                                                                                                                                                            |
| Model → help → script → device → durable screenshot download | `build/accessibility-agent-verification-0e058fcc-0809-48bb-84b9-b36bd89f231d/report.json`; evidence session `9b0271b9-fb0f-4f79-a56c-36e810466c45` retained for artifact recovery inspection                                                                                                               |

The SDK supplies Page/Node objects, exact unique selectors, events, normalized gestures, system actions and assistive controls. Device requests remain sequential and individually authorized. New snapshots, captures and successful mutations invalidate live handles. Unknown/native-failure outcomes cannot be converted to success by catching a guest exception. Captured bytes remain trusted-side; publication uses the existing artifact protocol and does not promise rollback after commit.

The device evidence above predates the controller query and capture handle lifecycle changes. Continuous queries on one Page and capture consumption still require device revalidation.

The preceding full run, `build/ui-verification-b2b52655-0b7e-4ec5-bc76-0ced8a359d74/report.json`, failed before `back` with `UI_SNAPSHOT_STALE`, stage `lookup`. Inspection found the fixture idle barrier ran before launching the new Activity; it now waits after launch and before snapshot readiness. No native consistency check was weakened and no mutation retry was added. The subsequent full run passed, but the exact invalidating event in the earlier failure was not captured: its root cause is not claimed proven eliminated. Earlier restart/global-action restoration failures below remain historical evidence.

Cleanup inspection found no pending lease, queued request or result file and consent contained only `paused=true`. Bridge state records are different: `ExecutionBridge.complete/recover/consume` retains them for duplicate suppression and interrupted-execution recovery, while host task cleanup removes request/result files. Inspection counted 108 retained state records. They were not blindly deleted or mislabeled as active work; automatic terminal-record retention/compaction is not implemented. Direct native verifier-owned records are removed by that verifier after completion; evidence sessions/artifacts follow existing session retention.

The verifier's former `cat: ...result.json: No such file` message was an absent polling result, not a missing successful artifact. `readRecord` now explicitly returns JSON null for an absent path rather than classifying localized stderr; present-file read failures and malformed JSON still fail. Absent, valid and malformed record cases were checked on the isolated device.

Remaining acceptance boundaries: unattended background process death, old-grant device upgrades, actual accessibility focus with touch exploration enabled, lock/reboot endurance, additional APIs/devices and Compose node quality. This is implementation plus the documented single-device/script/model acceptance, not exhaustive Android coverage or production release readiness.

## Historical operation-interface verification on 2026-12-27

Device: OPD2413, API 36. Isolated package: `dev.noobot.mobile.uicheck`. The normal `dev.noobot.mobile` installation was not replaced or cleared.

APK SHA-256: `0ba11405b8a9806a287baf4bfe9fd98123b4d38c422b72641ff1fa278d0925b2`.

Initial grant-only checks passed on device:

1. Native multi-choice picker is present.
2. Adding persistent app B retains persistent app A.
3. Adding temporary access retains persistent consent and does not persist the temporary app.
4. Reading Noobot's own authorization UI through the device tool is denied.
5. Pause survives a runtime-process restart.
6. Explicit multi-app resume works.
7. Persistent consent resumes in a new session after runtime restart and service reconnection.
8. Revoking one app preserves the other app and rotates the session.

The initial verifier cleared all test grants afterwards. Evidence is in `build/ui-verification-38a6dd6a-b11d-4f87-af32-5b21490c9514/report.json`, with status `partial`, not `passed`. The subsequent full run below supersedes its installation blocker.

Also passed: Debug full APK build, 20 Android unit tests, Android lint, 27 execution-isolation protocol tests, 25 UI/ADB/tool-schema tests, 19 Android source-guard tests, Android contracts, and three frontend interaction-session tests.

### Full device run at 07:34–07:35 UTC

- Installed both disposable fixture apps using the vendor's confirmation UI and simulated gestures under the owner's explicit authorization. The observer package is also installed. No system installation component was disabled or uninstalled.
- The first full run failed because Android exposed the fixture button as `SEARCH`, while the verifier expected `Search`. Independent instrumentation confirmed that casing. The verifier now compares that exact label case-insensitively; action-result and fixture-state assertions remain unchanged.
- The next full run passed all **23 checks**: the eight consent checks above, Chinese `setText`, click, long-click, scroll, node-relative tap and swipe, wait timeout, windows, screenshot, stale-snapshot rejection, sensitive-page rejection, WebView, back, home, and a second-app snapshot.
- Report: `build/ui-verification-ca03ee83-6228-427e-979a-ef3e0cb95eff/report.json`, status `passed`, finished `2026-12-27T07:35:12.716Z`. The tested APK digest is unchanged.
- Cleanup completed: all fixture-app grants were revoked. The normal Noobot package was not replaced or cleared. This is acceptance of the scripted cases on this device, not proof of every device/API combination or long-running behavior.

### Installation protection settings inspected

- The vendor installation settings already showed **installation enhanced protection off**; its detail switch was unchecked. The global ADB verification setting `verifier_verify_adb_installs` was already `0`. These were observed states, not changes made by this run.
- The independent identity-verification settings listed graphical verification and an optional lock-screen password, with ordering controls but no disable control on the inspected page. Its remaining checks were completed through the installation UI. This is **not** evidence that all system installation protection has been disabled.

### Later validation and remaining acceptance scope

- Locked-screen endurance, device reboot, additional Android/API versions and Compose node quality remain unverified. Model-to-device verification was completed later through the script interface above.
- The initial native-gate blockage and 25 Detekt findings were resolved without exemptions. Latest full native gate passed in `build/accessibility-native-final.log`: Python tests, Ruff, ShellCheck, Detekt, Android lint, **37 Android unit tests**, full build and clang-tidy. Package validation passed in `build/accessibility-package-final.log`; the isolated build passed in `build/accessibility-isolated-final.log`. The snapshot-difference nullable-call warnings were corrected. Source guard and its 19 tests passed in `build/accessibility-source-check.log`; host tests passed 42/42 in `build/accessibility-host-tests.log`, and execution-isolation tests 27/27 in `build/accessibility-protocol-tests.log`.
- The historical full device report `build/ui-verification-ced7ebab-9f21-48cd-8eb4-17600ac564d8/report.json` passed **40 checks**, finished `2026-12-27T10:10:27.473Z`, APK SHA-256 `0797073a212166ce3d5eeda59e88b524255104d16fc5888cf60c6ae2c7dcb0a4`. This includes category denials/persistence, text navigation, node actions, event filtering, auxiliary controller changes/restoration, gestures, system actions and revoking consent during an outstanding event wait. The revoked request returned `UI_RESULT_UNKNOWN` without event data. All test grants were revoked; preference inspection showed only `paused=true`.
- Six event-buffer unit tests cover bounded overflow/loss, pagination, app/type filtering, omitted/future/negative cursors and session clearing. This is deterministic buffer coverage, not a claim of sustained event-storm device acceptance.
- Foreground runtime-process restart and category/session restoration passed. Background process-death recovery is not accepted; an earlier run required manual service recovery. Do not equate foreground restart with unattended background recovery.
- A previous full run timed out restoring the fixture after a global action. The latest full run did not reproduce it. Readiness failures now retain launch output, last snapshot error, bridge state and focused/resumed activity metadata. Root cause remains unconfirmed, not declared fixed by a passing retry.
- Actual accessibility focus was not exercised because touch exploration was disabled; explicit unsupported-condition rejection was verified. Old-grant upgrade runtime tests, broader revocation races and parameter boundaries remain additional acceptance work. API 31–32 controller compatibility has implementation/static evidence only. The earlier 23-check report above is historical evidence, not the latest APK acceptance. This feature implementation and single-device scripted regression are not a claim of exhaustive Android API support or production release readiness.

## Consent UI regression (2026-12-27)

The adaptive Compose grant page and multi-select dialogs use the application theme. The service approval window uses the same palette and spacing with native views. Secure windows and obscured-touch filtering remain enabled.

On OPD2413 (API 36, Chinese, landscape, night mode, font scale 1.0), the isolated `.uicheck` build passed 40 checks and revoked all fixture grants. See `build/ui-verification-0c383be6-52fb-4853-8f81-54371f759ce1/report.json` for the APK hash and individual checks. Single-app revocation now verifies package selection from the remembered list; manual entry for revocation is not covered by that check. A prior run failed at `home` with `UI_SNAPSHOT_STALE` during lookup; the triggering change remains unknown. These functional checks do not establish pixel-level appearance, compact-width, large-font or light-mode acceptance.

## Reproduction

Use an initialized, isolated `.uicheck` Debug build, Chinese device UI and the matching output metadata. Enable its accessibility service through Android settings. Install `build/ui-fixtures/a.apk`, `b.apk` and `observer.apk` with device-owner approval; `build-ui-fixtures.py` produces those disposable fixtures. Do not disable installation protection or use a real user's application as a fixture.

From the repository root:

```sh
ANDROID_SERIAL=68f5ba2b node client/android/tests/accessibility/verify-ui.mjs --grants-only
ANDROID_SERIAL=68f5ba2b node client/android/tests/accessibility/verify-ui.mjs --operations-only
ANDROID_SERIAL=68f5ba2b node client/android/tests/accessibility/verify-ui.mjs
ANDROID_SERIAL=68f5ba2b node client/android/tests/accessibility/verify-accessibility-script.mjs
ANDROID_SERIAL=68f5ba2b node client/android/tests/accessibility/verify-accessibility-agent.mjs
```

The first command tests consent; the second tests operations without process-restart cases. Both produce a partial report. The third runs the complete scripted suite. Operations require both fixture activities. All modes are restricted to the isolated package and write a fresh JSON report under `client/android/build/`. They do not install APKs, change system accessibility settings, or grant system permissions. Their consent tests replace only fixture-package grants and revoke those grants during cleanup.
