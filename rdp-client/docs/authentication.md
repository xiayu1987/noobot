# Authentication feasibility gate

The default provider lives in `src/security/ntlm-context.js`. Both the desktop client and the qualification command use it. The candidate evaluations below describe earlier investigations.

## Verified implementation

The transport negotiates X.224 HYBRID and requires trusted TLS with endpoint verification. CredSSP TSRequest messages now have an internal DER encoder, decoder and streaming framer. Canonical lengths, positive uint32 error codes, ordered explicit tags, nonce length, token count and aggregate message size are checked. A message is limited to one MiB including its DER header, with at most 64 negotiation tokens. These admission limits are local policy rather than protocol limits.

The binding helper implements the version 5/6 client and server SHA-256 binding hashes using Node.js crypto, including the required NUL-terminated direction labels. Verification compares a previously unwrapped server message with the expected binding using constant-time comparison. The helper alone does not authenticate the server: the caller still needs trusted TLS, the certificate's exact public-key BIT STRING payload and security-context integrity/confidentiality verification.

The transport separates TCP `host` from the expected certificate `serverName` (default: `host`). Trust uses either CA verification or an explicitly configured SHA-256 certificate fingerprint. Pinning still checks certificate validity and server identity. Tests cover correct pins, replacement certificates, incorrect pins, expired/not-yet-valid certificates and identity mismatch. Inspection grants no trust. RSA public-key bits are checked against independent OpenSSL output; EC points are checked against JWK coordinates. These tests do not establish live-server identity.

The tests include handwritten DER fixtures derived from the schema and hash vectors computed independently with Python hashlib. They are synthetic protocol fixtures, not a captured Windows authentication exchange. They do not prove wire compatibility of a security provider.

## Built-in provider acceptance

The SDK implements NTLM and SPNEGO in JavaScript, including local cryptographic routines in `src/security/ntlm-crypto.js`. The default path has no Koffi or system GSSAPI dependency. Independent pyspnego fixtures cover interoperability, message protection, concurrent contexts and CredSSP binding and delegation. The cryptographic implementation still needs independent review.

## Candidate: kerberos 7.1.0

The npm package metadata, declarations and Unix/Windows native source were inspected from the published package. The examined archive has npm SHA-1 `4a6da6c5f16be5723668ba2d87bf09b29ba5b96f`.

- `index.d.ts` documents `initializeClient` options `user` and `pass` as Windows-only. The Unix initializer uses GSSAPI credentials rather than acquiring credentials from those options.
- `src/unix/kerberos_gss.cc` calls `gss_wrap` and `gss_unwrap`. With no authorization-user option, wrapping operates on the supplied binary data after base64 decoding. This is a promising message-protection primitive, not evidence of the protected-message format required by CredSSP.
- `src/win32/kerberos_sspi.cc` uses SSPI `EncryptMessage`. Windows behavior has not been exercised here.
- Isolated npm installation left the native installation script blocked under the existing script policy. Loading the module failed with `MODULE_NOT_FOUND` for `kerberos.node`. Script approval was not changed, and the package was not added to the root or SDK manifests.

Decision: retain this as a candidate for a ticket-backed GSSAPI environment. It does not currently satisfy the Linux-to-Windows explicit local-account/password path. Neither approving its native build nor observing methods named `wrap` and `unwrap` would establish that compatibility.

## Candidate: @winlinux/auth 1.1.0

The published npm archive was downloaded with lifecycle scripts disabled and inspected without installing or executing its code. Archive SHA-1: `d3c4f3db814a5e217de04a685718a87aa3243908`. No SDK dependency or root lockfile was changed by this review.

- `dist/src/auth/credssp/provider.js` implements CredSSP for WinRM, including a nested in-memory TLS token stream. `dist/src/auth/credssp/tls.js` sets `rejectUnauthorized: false` and exposes no trust configuration on that path. This provider cannot be directly attached to the already verified RDP TLS socket and does not meet this SDK's certificate policy.
- The separate exported `NtlmAuthProvider` creates contexts with `step`, `wrap`, `unwrap` and `dispose`. Its NTLM crypto uses `hash-wasm` for MD4, `des.js` for DES and a package-local RC4 implementation. These APIs are a candidate for further evaluation, not proof of reviewed cryptography or RDP interoperability.
- The WinRM CredSSP provider explicitly selects the internal context's `mechListMICSealState: 'spnego'` option; the public NTLM provider's factory does not expose this option. Message sequence and sealing behavior must be independently tested before adapting that public provider to CredSSP. Do not import private package paths to bypass its public contract.
- In the inspected `dispose`, the context clears the exported key but retains its credentials reference, and the sealing implementation uses `Buffer.equals` for the unsealed checksum. Credential retention and integrity verification require assessment before acceptance; this review did not demonstrate an exploit.
- This host does not have `/usr/bin/kinit` or the checked Debian x64 `gssntlmssp.so` path. That does not prove their absence from every possible installation path; neither is presently a verified authentication route.

Decision: do not adopt the package's complete CredSSP provider. Retain the separate NTLM context as an unverified candidate requiring independent fixtures and resource/security review. No real credentials were supplied and no Windows login was attempted during this review.

## Remaining acceptance gate

A reproducible [qualification command](qualification.md) drives verified TLS and either built-in NTLM or provider-injected delegation. It closes its owned transport, uses one overall deadline, defers provider loading until TLS verification and emits redacted stage reports. Delegation-written alone does not establish authentication acceptance or desktop readiness. Explicitly trusted Windows desktop tests subsequently reached MCS, licensing and activation, demonstrating progress beyond the earlier certificate and authentication blockers.

See the [target observations](qualification.md#target-observation-on-2026-12-13) for session selection and desktop acceptance. Broader account policies and production deployment remain open. Native dependency deployment applies to optional providers that require it.

Independent fixtures cover negotiation, server-binding mismatch, malformed exchanges, cancellation, replay/tamper rejection and release. Desktop tests independently construct server wire data and verify complete-frame gating and input packet bytes. The registered adapter lives in `connector-instances/src/desktop/rdp.js`. Its Windows acceptance evidence and outstanding checks are maintained in the qualification record.

The independent fixtures use synthetic credentials. See [target observations](qualification.md#target-observation-on-2026-12-13) for the scope of desktop acceptance.

## Sources

- [Microsoft MS-CSSP specification](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-cssp/), especially TSRequest in section 2.2.1 and binding operations in section 3.1.5.
- [kerberos 7.1.0 on npm](https://www.npmjs.com/package/kerberos/v/7.1.0), including its published declarations and native source.
- [mongodb-js/kerberos](https://github.com/mongodb-js/kerberos), documenting the native security APIs and deployment prerequisites.
- [@winlinux/auth 1.1.0 on npm](https://www.npmjs.com/package/@winlinux/auth/v/1.1.0), published package source inspected for this review.
