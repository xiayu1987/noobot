# Headless RDP architecture decision

Status: accepted implementation direction; delivery incomplete. Recorded against the inspected checkout on 2026-12-13. This decision specifies the target boundary without claiming that a working desktop client exists.

## Decision and scope

Build `@noobot/rdp-client` as an independent, event-driven Node.js ESM workspace using JavaScript. Implement the RDP protocol in this package. Reuse standard TLS and reviewed authentication components. Production must not require a third-party RDP driver, a local display server or an external desktop-client process.

The Noobot adapter will use the existing `access_connector` entry, connector operation definitions, instance configuration, runtime lifecycle and artifact service. The SDK must not import Noobot runtime or business services. Only modules with implemented responsibilities should exist; directory scaffolding is not a deliverable.

Initial desktop operations are screenshot, click, key, Unicode text input and disconnect. Wait-for-change and region capture already exist on the graphics reader but are not registered connector operations. Scroll and drag remain later extensions. Device, drive and file redirection are outside the initial scope.

## Authoritative state and data flow

| Fact                                                 | Owner                                     | Consumer constraint                                                                         |
| ---------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| Configured endpoint and requested display dimensions | Existing connector instance configuration | Requested dimensions never stand in for negotiated dimensions                               |
| Authorized connector access and runtime handle       | Connector Runtime                         | The adapter must use runtime authorization and require the actual business session identity |
| Mapping from a business session to its SDK instance  | Future connector adapter                  | One authorized desktop per SDK instance; no cross-session desktop sharing                   |
| Negotiation, activation and connection state         | SDK desktop session                       | The adapter must derive connection status from this state                                   |
| Actual dimensions, committed pixels and revision     | Framebuffer                               | Producers validate updates before committing; consumers have read-only views                |
| PNG bytes and capture timestamp                      | Capture derived cache                     | Cache identity includes frame revision and region; delivered reader bytes are isolated      |
| Published screenshot reference                       | Noobot artifact service                   | Neither the SDK nor an adapter-local file index invents attachment references               |

The intended flow is network bytes -> bounded protocol parser -> negotiated graphics decoder -> checked framebuffer update -> revision notification -> requested capture -> PNG Buffer -> connector artifact publication. Input flows from the operation contract through adapter validation, ordered SDK input and negotiated wire PDUs. A completed input write does not prove success in the target application.

The implemented graphics storage is RGB24, three bytes per pixel. The four-byte memory table in the initial proposal is not this implementation's actual pixel allocation. Decoded batches, coverage tracking, raw input, scanline snapshots, compression and isolated output copies require additional memory.

`capturedAt` describes the snapshot before compression. Cache hits preserve it. Revisions currently advance for committed updates even when pixels remain identical; they identify update freshness, not semantic or visual change. Incomplete desktop coverage and closed producers cannot return a usable current screenshot.

## Lifetime and concurrency

The desktop session owns its transport, security context, activation state, framebuffer and tasks. Failed negotiation, peer shutdown, explicit disconnect, parent cancellation and idle expiration converge on an idempotent close path. Pending observations reject on closure and derived caches become inaccessible. Local trusted-TLS fixtures verify these paths through the public package entry.

Transport negotiation and credential delegation are separate internal steps. TLS establishment does not establish authentication. Writing the final CredSSP delegation packet does not prove server acceptance. Desktop readiness requires the subsequent RDP connection sequence and activation; screenshot readiness additionally requires valid framebuffer coverage.

Each TLS transport can be claimed for at most one CredSSP exchange. A weak socket-membership guard rejects concurrent and repeated delegation with `ERR_CREDSSP_REUSE`, before acquiring another security context or adding listeners. It does not retain sockets or store another copy of desktop state. Invalid arguments and pre-cancellation do not claim a connection. A half-closed TLS socket is rejected before context acquisition. Failure closes the owned transport; cancellation joins disposal, including contexts delivered after cancellation by a cooperative factory.

The per-instance input queue admits at most 64 operations and serializes them without automatic replay. Observation cancellation does not cancel a shared encoder used by other observers. Credential access remains callback-based; plaintext bytes are cleared where owned, while JavaScript strings and provider-owned storage cannot be assumed erasable.

## Resource policy and measured performance

Existing graphics limits include 16,777,216 pixels, a decoded-batch pixel budget, 64 pending reads per framebuffer and two active regional encoders. These limits do not constitute a global RSS budget. A production session also needs bounded network queues and a process-level concurrent-session budget informed by measurements.

Compression uses asynchronous Node.js zlib. Full-frame requests coalesce and reuse a revision cache; regions are bounded separately. There is no continuous screenshot loop. Internal image exchange stays binary; the connector must use the supported artifact contract at the publication boundary rather than invent a second image transport.

Fresh local high-entropy capture benchmark on Node.js v26.9.0/Linux, 2026-12-13:

| Dimensions  | First PNG ms | Cached read ms | Max event-loop delay ms | Process RSS MiB |
| ----------- | -----------: | -------------: | ----------------------: | --------------: |
| 1280 x 720  |        56.04 |           0.82 |                    3.69 |           84.38 |
| 1920 x 1080 |       103.73 |           0.96 |                    5.75 |          133.58 |
| 3840 x 2160 |       379.32 |           3.05 |                   18.97 |          232.10 |

These are single-process, single-run observations, not Windows session results or stable thresholds. RSS includes allocations retained from earlier benchmark cases. The 4K loop delay warrants profiling snapshot copies and PNG assembly before deciding whether workers improve the actual bottleneck.

## Authentication gate

Trust the configured CA and independently supplied server identity. TCP `host` and TLS `serverName` are distinct inputs; an IP connection can verify a DNS certificate without weakening CA verification. Do not trust a peer certificate merely because it was returned by the target.

The desktop client and diagnostic command load the same built-in provider after TLS verification. See the [context contract](security-context.md) and [authentication assessment](authentication.md). Only independent test fixtures use Python.

The SDK reports `ERR_RDP_SESSION_SELECTION_REQUIRED` on `LOGON_MSG_BUMP_OPTIONS` and releases its own connection. See the [target observations](qualification.md#target-observation-on-2026-12-13) for live evidence.

## Ordered acceptance gates

| Stage | Current evidence                                                                                                  | Required completion evidence                                                                                               |
| ----- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| P0    | Workspace boundary, certificate trust, built-in NTLM/SPNEGO and independent CredSSP fixtures                      | Cryptographic review and broader account-policy acceptance                                                                 |
| P1    | Local bitmap fidelity, transactional validation, coverage, asynchronous capture, cancellation, cache/read budgets | Independent real-server fixtures for the supported negotiated graphics modes                                               |
| P2    | Desktop state machine, complete-frame gating, ordered bounded input, cancellation and release tests               | Real-server lifetime and stability acceptance                                                                              |
| P3    | Desktop and input fixtures, [Windows observations](qualification.md)                                              | Broader graphics and keyboard layouts                                                                                      |
| P4    | SDK connector adapter and session artifact publication                                                            | Cross-session isolation and target SFTP verification                                                                       |
| P5    | Local benchmark and graphics lifecycle tests                                                                      | End-to-end CPU/RSS/loop-delay measurements, 24-hour stability, 100 actual connect/release cycles and repository regression |

The adapter in `connector-instances/src/desktop/rdp.js` uses SDK session state for readiness. TLS and delegation progress alone cannot establish readiness.

## Reproducible local checks

Run from the repository root:

```sh
npm test -w @noobot/rdp-client
npm test -w @noobot/connector-instances
npm exec -- eslint rdp-client/src rdp-client/__tests__ --max-warnings 0
```

See [qualification](qualification.md) for test configuration, Windows observations and outstanding acceptance work.
