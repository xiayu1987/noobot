# Authentication qualification command

The command tests X.224, TLS and optional CredSSP with the built-in NTLM provider or an injected provider. It does not accept a desktop session, issue desktop input, or register a connector.

Run from the repository root with an explicitly authorized target:

```sh
npm run probe:authentication -w @noobot/rdp-client -- --host HOST --server-name CERTIFICATE_NAME --ca /absolute/path/trusted-ca.pem
```

Obtain the public CA or server certificate through the target's administration interface or another independently trusted channel. An unverified certificate downloaded from the same connection is not an independent trust source. A private CA is optional when the target already chains to the runtime's trusted roots. DNS identity and network address may differ. Verification is always enabled; there is no insecure mode.

The default port is 3389 and the default total deadline is 5000 ms. `--port` and `--timeout-ms` accept positive decimal integers. The SDK validates their ranges. Unknown options are rejected. No command-line username or password options exist.

## Built-in username/password authentication

Inspect public certificate information without sending credentials:

```sh
npm run probe:authentication -w @noobot/rdp-client -- --host HOST --inspect-certificate
```

Confirm the certificate using the server administration interface or another trusted connection. Inspection never persists trust. For a self-signed certificate, configure its confirmed SHA-256 fingerprint and certificate name:

```sh
npm run probe:authentication -w @noobot/rdp-client -- --host HOST --server-name CERTIFICATE_NAME --certificate-sha256 CONFIRMED_SHA256 --authenticate
```

The credential source reads `RDP_USERNAME`, `RDP_PASSWORD` and optional `RDP_DOMAIN` from the environment supplied by secure deployment configuration. Do not put real passwords in shell history or documentation. Passwords must be nonempty Unicode strings without NUL; username and domain also cannot contain NUL. The provider does not persist plaintext credentials. Credentials are acquired for context negotiation after TLS verification, and delegated only after protected server-binding verification.

Set `RDP_REFERENCE_PYTHONPATH` to the directory containing the independent Python `spnego` package to enable interoperability tests. The default suite skips tests requiring that peer when the variable is absent.

```sh
RDP_REFERENCE_PYTHONPATH=/absolute/path/pyspnego node --test rdp-client/__tests__/ntlm-context.test.js
```

The reference fixture uses pyspnego 0.12.0 and synthetic credentials. Missing prerequisites fail explicitly enabled tests. Neither synthetic interoperability nor a successful delegation write proves Windows login.

## Optional provider qualification

Add `--provider /absolute/path/provider.mjs` to exercise credential delegation with a candidate standard authentication component. This module is trusted local code; do not load downloaded or unreviewed modules. It must export exactly the two required callbacks:

- `createContext({ signal })` returns a fresh context implementing the [security-context contract](security-context.md).
- `getCredentials({ signal })` obtains delegation values from the deployment's existing secure configuration. It is called only after the server's protected TLS public-key binding has been verified.

The module is imported only after TLS trust and identity checks pass. This avoids initializing the candidate provider for an untrusted endpoint. The probe itself has no credential store and does not install a provider, read password files, infer a provider from an account name, change native build policy or weaken server security. A module that starts background work or logs secrets is responsible for those side effects; the command cannot sandbox trusted provider code.

One total deadline covers TCP, X.224, TLS, context acquisition, CredSSP and the final write. Provider methods must honor cancellation. The probe joins context disposal and closes its owned socket before settling. Each invocation makes one connection and performs no automatic retry or replay.

## Reports and exit status

The command emits a JSON report and exits 0 when the requested probe steps complete, or 1 when a step fails. `--help` prints usage without networking. Configuration errors are reported separately from transport and delegation failures. Diagnostic errors contain only a fixed stage and an allowlisted code, never an arbitrary provider exception, stack, account name or credential value. The internal function retains the original exception as `cause` for deliberate local debugging; do not log it with credentials present.

Successful transport reports include `stage: "transport-verified"`, negotiated TLS version/cipher and the verified certificate's SHA-256 fingerprint. Optional delegation reports use `stage: "delegation-written"`. Both include `authenticationAccepted: null` and `desktopReady: false`.

These fields are intentional: the final CredSSP write callback does not establish server acceptance. A later RDP connection sequence and activation are still necessary. A successful command must not be used as the P3/P4 readiness gate. It does not qualify the component's cryptography or establish that returned security-property flags are truthful. Independent provider fixtures and Windows interoperability remain required.

## Target observation on 2026-12-13

After explicit certificate trust, Windows tests reached TLS, CredSSP delegation, MCS/channel joining, licensing and activation. One attempt ended with `0xFFFFFFFB` (`LOGON_MSG_BUMP_OPTIONS`) before the first bitmap. Local tests verify that the SDK reports `ERR_RDP_SESSION_SELECTION_REQUIRED` and releases its connection. No automatic session replacement was tested or implemented.

A subsequent authorized session produced a 1280 × 720 desktop. Published connector screenshots confirmed pointer and keyboard effects, including a single 64-character input sample. The desktop file check used PowerShell.

The connected Windows target also completed SFTP upload, download and session attachment publication for an 11-byte binary sample containing NUL, non-ASCII bytes, Chinese UTF-8 and CRLF. Readback matched the uploaded Base64 exactly. A second upload to the same name failed with the server's generic SFTP `Failure` response. A subsequent download matched the original bytes, confirming that this failed attempt did not overwrite the file. The generic response alone does not classify the failure reason. The sample `noobot-audit-e983e7aa.bin` remains in the configured SFTP account home.

A separate 11-byte sample, `noobot-review-e983e7aa.bin`, also completed upload, download and attachment publication. Its downloaded bytes matched the original bytes exactly. On 2026-12-14, both historical samples were still downloadable and each produced an 11-byte session attachment.

These live results qualify the connector code loaded by the running service at test time. Loading and exercising the latest trust-confirmation changes through the running service remains unverified. Automated coverage checks exact confirmation matching and expiry before persistence, fixed-key authentication, SFTP subsystem failures, cancellation and transfer cleanup.

The current automated review passed all 215 RDP tests with the independent Python reference enabled. Connection capability flags, activation and bitmap decoding share the implemented 16/24/32-bit color-depth definition. SFTP tests additionally verify that cancellation during reading, final attribute validation or remote handle closure prevents attachment publication. Session attachment publication uses the shared authority commit flow, which does not accept a cancellation signal once publication has begun.

Outstanding work includes broader image fidelity, production deployment, 24-hour stability and 100 real desktop reconnect cycles. Confirm session ownership and use secure configuration for credentials before further live tests.
