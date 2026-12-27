# Android accessibility script contract

The public tool accepts `script_body` (an async JavaScript function body) and optional JSON object `arguments`. Only `android` and `args` are injected. The native operation contract remains internal. `android-accessibility-script.js` owns SDK mappings and execution limits; `android-accessibility-contract.json` owns native parameter constraints and event identifiers. Implementations must consume these definitions, not infer missing values or retain an alternate public operation entry.

Each device call requires the same active device session and category authorization. Page/node handles are execution-local. A new snapshot replaces the prior page. Capture and mutation consume it. Read operations and assistive queries preserve it unless the UI changes. For assistive operations, the optional native fields are mutation inputs: queries supply none. `magnification.set` requires scale or paired center coordinates; reset is exclusively `magnification.reset()`. `softKeyboard.set` requires mode.

Failed or unknown native calls are fatal even when caught by guest code. Device operations are sequential; they are never automatically replayed. Cancellation terminates the guest and drains outstanding bridge work before returning. An unknown device outcome is not evidence that its action did not happen.

## Capture publication lifecycle

1. Authorized capture bytes remain exclusively in trusted execution memory. Guest code receives metadata, not image bytes. Script failure, cancellation or revocation before publication admission discards these bytes without persisting a session artifact.
2. After guest termination and bridge cleanup, publication admission checks cancellation, the current session, cancellation again, and the remaining execution budget. Calling the trusted publisher is the irreversible commit boundary. No further device operations are possible.
3. The publisher uses the existing session artifact delivery identity, durable publication work, authority events and recovery mechanism. Once admitted, later cancellation or source-device revocation does not retract previously authorized captured output. They prevent future device access, not historical session artifacts. The runtime must await publication and preserve its actual receipt; it must not hide a committed attachment by reporting post-commit cancellation as a rolled-back failure.
4. `artifactPublication` from the event protocol is the sole publication authority: `published`, `snapshot_unconfirmed`, or `registration_unconfirmed`. A completed script is not a claim that publication is confirmed. Unconfirmed publication must retain the existing recovery status and keys, without automatic device recapture or a second publication identity. Precondition/programming exceptions fail explicitly.
5. No attachment deletion is implied by cancellation after admission. Historical artifacts follow the session artifact retention/deletion lifecycle. This is not a transactional rollback of device actions or durable publication, and implementations must not advertise one.

The execution budget bounds the cancellable computation/device phase and publication admission. An admitted durable commit is drained, not abandoned on timeout; its duration is included in the returned total metric.
