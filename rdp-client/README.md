# Headless RDP client

Independent ESM workspace package. It has no Noobot runtime dependency, local display dependency, or external desktop process.

See the [architecture decision](docs/architecture.md) for module boundaries and the [qualification record](docs/qualification.md#target-observation-on-2026-12-13) for Windows evidence and outstanding deployment work.

## Implemented public API

`connectDesktop(options)`, `Framebuffer`, `createDesktopReader(frame)` and `createGraphicsSession(options)` are exported from `@noobot/rdp-client`.

`connectDesktop` accepts `host`, optional `port`, `serverName`, `ca` or `certificateFingerprint256`, requested dimensions, a `getCredentials({ signal })` callback, `timeoutMs`, `idleMs` and `signal`. The caller supplies `{ username, password, domain }` from secure configuration. The SDK uses its built-in NTLM context by default. An injected `createContext` must satisfy the internal security-context contract.

The returned session exposes actual `width`, `height`, `revision`, negotiated `capabilities`, `state`, `signal`, `capture`, `captureRegion`, `waitForChange`, `click({ x, y, button })`, `key(keys)`, `type(text)` and idempotent asynchronous `disconnect`. It becomes ready only after activation and complete initial pixel coverage. Input is ordered, bounded and never automatically replayed. Disconnect, remote failure and idle expiry invalidate screenshots. A Windows `LOGON_MSG_BUMP_OPTIONS` notification fails with `ERR_RDP_SESSION_SELECTION_REQUIRED`; no existing desktop is automatically replaced.

Call `recordActivity()` when a validated companion operation starts. It resets the same idle timer as desktop input and throws after closure. Background status polling does not extend the session.

A graphics session is created only after the protocol producer knows the actual desktop dimensions. It is not an authenticated RDP connection. The producer applies bitmap-update packets; consumers receive a read-only desktop view.

The desktop view exposes `width`, `height`, `revision`, `capture({ signal })`, `captureRegion(region, { signal })`, `waitForChange(revision, { signal })`, and `captureAfter(revision, { signal, region })`.

Full and regional captures return PNG Buffers, actual dimensions, the captured revision and an ISO `capturedAt` timestamp. The timestamp records snapshot creation before asynchronous compression, not result delivery. Cache hits preserve that timestamp. Regional captures also return `x` and `y`. Each reader owns its returned bytes. Cancelling one reader does not cancel a shared encoding job or other readers. Closing the producer invalidates pending and cached reads.

Revisions identify committed bitmap updates, including updates whose pixels are unchanged. They do not prove business-operation success. Initial partial desktop coverage cannot be captured as a complete desktop.

PNG compression uses asynchronous Node.js zlib. The implementation caches full-frame output, coalesces full-frame work, and bounds active regional encoders across revisions. Pixel storage is RGB24 (three bytes per pixel); decoded updates, coverage tracking, PNG scanline snapshots, compressed output and reader copies also consume memory. Do not estimate process RSS from pixel storage alone.

Each framebuffer admits at most 64 pending reads across waits, full captures and regional captures. Overflow rejects with `code: "ERR_DESKTOP_BUSY"` before starting an encoder or registering a waiter. Cancellation, completion and close release admission capacity. The existing limit of two active regional encoders separately rejects with `ERR_CAPTURE_BUSY`. A region spanning the whole desktop shares full-frame encoding and occupies one read slot. These are task-count limits, not a process-wide memory budget or a limit on buffers retained by consumers after delivery.

## Architecture delivery status

| Stage | Verified implementation                                                                                     | Remaining acceptance work                                                          |
| ----- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| P0    | Certificate pinning/CA, identity/validity checks, built-in NTLM/SPNEGO and independent CredSSP fixtures     | Cryptographic review and broader account-policy acceptance                         |
| P1    | Bitmap decoding, complete-frame coverage, asynchronous PNG, isolated cached reads, bounded read/region work | Broader negotiated graphics support and real-server image fixtures                 |
| P2    | Desktop lifecycle, complete first-frame gating, cancellation, deadlines, ordered input and idle release     | Real-server stability and deployment acceptance                                    |
| P3    | Windows desktop and local protocol fixtures                                                                 | Broader image and input coverage                                                   |
| P4    | SDK connector and session attachment publication                                                            | Cross-session and target SFTP verification                                         |
| P5    | Local graphics benchmark and repeated graphics-session release tests                                        | End-to-end performance, 24-hour stability and 100 network reconnect/release cycles |

The SDK does not import Noobot runtime services. Framebuffer pixels, dimensions and revision remain authoritative; PNG output is derived state. The connector adapter must use the SDK's actual session state rather than maintain another connection-state flag. No empty protocol modules or alternate driver-selection settings are introduced ahead of implementation.

## Actual implementation boundary

- Implemented: bitmap decoding, authoritative framebuffer, asynchronous PNG capture, cache isolation, graphic-session cancellation/idle release, X.224 HYBRID negotiation, TLS trust and endpoint verification, internal CredSSP TSRequest DER codec/framing, version 5/6 directional binding hashes, and a provider-injected CredSSP client exchange with password-delegation encoding.
- Implemented transport integration: `delegateRdpCredentials` drives the internal CredSSP exchange on an authorized TLS socket with an injected context factory, a total deadline, cancellation, write completion and bounded exact-message reads. Local trusted-TLS tests exercise fragmentation, following-PDU preservation and failure cleanup with a synthetic context.
- Implemented desktop profile: MCS/channel connection, licensing status, activation, refresh negotiation, bitmap updates and slow-path scancode, Unicode and pointer input. No device redirection, fast-path graphics, drawing orders, bulk compression or automatic reconnection is negotiated.
- `connector-instances/src/desktop/rdp.js` integrates the SDK. The connector handles SFTP separately from the desktop session.
- The transport module is internal. Completing a TLS handshake must not be reported as desktop readiness.

## Authentication feasibility

See the [authentication assessment](docs/authentication.md) for the built-in provider, independent interoperability checks and remaining review scope.

The internal CredSSP codec accepts versions 2 through 6, enforces canonical DER and ordered unique fields, and admits at most one MiB per message and 64 negotiation tokens. These are local resource limits. Streaming decode handles fragmented and coalesced TLS records and rejects oversized lengths before allocating a message body. Binding helpers use Node.js SHA-256 and constant-time comparison; they require an already verified, unwrapped security-context message. Certificate extraction uses Node.js X.509 validation and reads the actual subjectPublicKey BIT STRING payload, without its unused-bits byte or SPKI wrapper. It does not establish certificate trust, a security context, message protection or credential delegation. Synthetic DER fixtures and Python-derived hash vectors do not constitute Windows interoperability evidence.

The internal transport accepts `serverName` separately from the network `host`, defaulting to `host`. An IP endpoint can therefore use a trusted certificate issued to its independently configured DNS identity. TLS uses that identity for SNI and certificate verification, while TCP still uses `host`. An explicit identity does not bypass CA validation; unknown issuers and mismatched identities remain errors. Never infer trust or the expected identity from an unverified peer certificate.

The [authentication assessment](docs/authentication.md) records earlier candidates and their source references.

The [qualification command](docs/qualification.md) now provides a reproducible transport check and optional provider-injected delegation check. Run `npm run probe:authentication -w @noobot/rdp-client -- --host HOST` from the repository root, supplying the independently trusted CA and server identity when needed. A private self-signed certificate can be explicitly trusted through `--ca`; a public certificate is not required. The command applies one overall deadline, defers provider loading until TLS verification, joins resource release and emits redacted reports. Neither a successful TLS check nor a delegation write establishes authentication acceptance or desktop readiness.

### Internal CredSSP exchange

`src/security/credssp-client.js` implements a bounded, sequential protocol exchange behind the public desktop API. Its wire structures remain internal. See [the provider contract](docs/security-context.md).

The engine requires negotiated integrity and confidentiality, rejects server versions below 5 and version changes, sends the last outgoing negotiation token together with the client binding, and fetches delegation credentials only after verified server binding. Password delegation uses a DER TSCredentials wrapper with credType 1 and UTF-16LE TSPasswordCreds. Temporary plaintext byte buffers are cleared; JavaScript strings cannot be reliably erased, so the engine stores a credential callback rather than credential strings. The authentication provider's own credential retention remains a separate acceptance requirement.

Synthetic context tests establish sequencing, binding rejection, cancellation, bounded rounds, Unicode encoding and disposal behavior. They do not validate SPNEGO, encryption, real-server acceptance or a usable desktop. The `credentials-ready` state only means an outgoing encrypted delegation packet was constructed; it does not mean the packet was sent or authentication succeeded.

## Verification on 2026-12-13

- See [qualification](docs/qualification.md) for the SDK regression results and independent interoperability test setup.
- ESLint passed with zero warnings for the SDK source and tests. The modified transport implementation and test use the repository's Prettier formatting.
- The table records a single historical run with a local high-entropy fixture. The original benchmark script is unavailable. See [local checks](docs/architecture.md#reproducible-local-checks) for current functional tests.

| Dimensions  | First PNG ms | Cached read ms | Max event-loop delay ms | Process RSS MiB |
| ----------- | -----------: | -------------: | ----------------------: | --------------: |
| 1280 x 720  |        56.04 |           0.82 |                    3.69 |           84.38 |
| 1920 x 1080 |       103.73 |           0.96 |                    5.75 |          133.58 |
| 3840 x 2160 |       379.32 |           3.05 |                   18.97 |          232.10 |

The 4K result warrants further memory/loop-delay profiling before selecting a worker design. No 24-hour stability run or 100 real network reconnect cycles has been performed. The existing 100-release test covers graphics sessions only.

See [target observations](docs/qualification.md#target-observation-on-2026-12-13) for the scope of live testing.
