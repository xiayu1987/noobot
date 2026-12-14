# Internal security-context contract

This contract describes the internal `CredsspClient` dependency boundary. It is not an SDK desktop API or an approved authentication implementation. No third-party security package has been accepted by implementing this interface alone.

## Ownership and transport prerequisites

The caller must obtain `serverPublicKey` from the certificate of an authorized TLS connection using `extractCertificatePublicKey`. Supplying arbitrary bytes does not establish trust. The exchange copies those bytes and owns the supplied context after successful construction. If construction fails, ownership remains with the caller.

`start()` returns a DER TSRequest packet. Each `receive(packet)` accepts one complete DER TSRequest and returns the next packet. The internal `src/transport/delegate.js` owner drives those methods on a trusted TLS socket. After delegation, `src/client.js` performs MCS, licensing and activation, then waits for complete initial pixel coverage before returning a desktop session. Failed or uncertain exchanges must never be replayed automatically.

`delegateRdpCredentials(socket, { createContext, getCredentials, timeoutMs, signal })` requires an authorized client `TLSSocket`, obtained through the endpoint-verifying RDP transport. The caller must exclusively own reads and writes during delegation. The function derives the binding key from that socket's certificate; callers cannot override it. `createContext({ signal })` transfers a fresh provider context to the transport and must honor cancellation, as must the context methods. The deadline covers context acquisition, negotiation and the final write. On failure, the socket is destroyed and context disposal is joined. Invalid arguments and pre-cancellation reject before acquiring a context or taking ownership of the socket.

A transport is claimed once, before context acquisition. Concurrent calls and subsequent calls after successful delegation reject with `ERR_CREDSSP_REUSE`, without acquiring another context, installing listeners or destroying the owning call's socket. The weak membership guard does not retain sockets or duplicate session state. A new authentication attempt requires a fresh transport. Half-closed transports reject before claiming ownership. A context returned by a cooperative factory after cancellation is still disposed before the original call settles.

Messages are read with an aggregate one-MiB DER limit, without consuming bytes belonging to a subsequent RDP packet. Partial bodies consume available bytes before awaiting more traffic, avoiding a readable-event busy loop. Each write is awaited before another message is processed. Successful return means the delegation packet's write callback completed and the context was disposed; it proves neither server acceptance nor desktop readiness. On success the caller retains the socket, including any buffered subsequent protocol bytes. Local TLS tests use a synthetic context and therefore do not validate the authentication provider or Windows interoperability.

The caller must close the exchange on every socket error, cancellation or timeout. `close()` signals the provider to cancel, waits for the in-flight operation, clears owned buffers and joins disposal. Providers must honor cancellation and settle their operations; a provider that ignores cancellation cannot meet resource-release acceptance. Duplicate closes share disposal. Overlapping exchange operations reject with `ERR_CREDSSP_BUSY`.

## Required context methods

| Method                               | Result                                               | Requirement                                                                                                                                                                              |
| ------------------------------------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `step(token, { signal })`            | `{ token?, complete, integrity?, confidentiality? }` | The first token is undefined. Later tokens are server SPNEGO bytes. Returned token bytes must be nonempty if present. Completion must report both integrity and confidentiality as true. |
| `wrap(plaintext, { signal })`        | `Buffer`                                             | Return CredSSP-compatible protected bytes with integrity and confidentiality, preserving the negotiated sequence state.                                                                  |
| `unwrap(protectedBytes, { signal })` | `Buffer`                                             | Verify message integrity before returning plaintext; reject corrupt or out-of-order messages.                                                                                            |
| `dispose()`                          | void or promise                                      | Release context handles and credential references; called once after final delegation packet construction, failure or close.                                                             |

Methods may return promises. The engine borrows returned buffers only for its current operation. Inputs may be cleared immediately after the method settles; providers must not retain plaintext inputs. `unwrap` results are cleared after binding verification. Buffers must not alias provider state needed by later operations. Native handles and provider-owned secrets remain the provider's responsibility.

Each completed `step` must report the negotiated security properties, including an optional final server-token step. A property named `complete` alone does not demonstrate message protection. A provider's wrapper format must be independently verified against CredSSP, rather than inferred from GSSAPI or HTTP authentication APIs with similar names.

## Delegation source

`getCredentials({ signal })` returns `{ domain, username, password }`, synchronously or asynchronously. `domain` defaults to an empty string and username must be nonempty. Strings must be well-formed Unicode. The combined UTF-16LE fields are limited to 64 KiB by local policy. The CredSSP engine invokes this callback for delegation after verifying the protected server binding. The built-in NTLM provider separately acquires credentials for authentication after TLS verification, before that binding exchange. The desktop client acquires them again for Client Info after delegation. The credential source must provide a consistent identity throughout one connection attempt.

The callback is released after completion or close. The engine does not cache returned strings. JavaScript strings and allocations inside external providers cannot be securely erased by this engine. The application must use its existing credential store and avoid logging returned credentials or DER delegation plaintext.

## Completion semantics and acceptance

`credentials-ready` means a protected outgoing delegation packet exists. The engine disposes its security context at that point because CredSSP no longer requires it. The transport must still send the packet and complete the RDP connection sequence before reporting readiness. `closed` describes the exchange lifetime, not the connection state of a desktop client.

Local policy permits at most 32 incoming exchange rounds and messages remain subject to the DER codec's one-MiB limit. Only CredSSP 5 and 6 are accepted by this engine. The generic codec continues to parse versions 2 through 6 for independent protocol inspection.

Protocol-engine and local TLS tests use a synthetic context with visibly unencrypted framing. This test double checks ordering and resource handling. Separate pyspnego fixtures exercise the built-in NTLM/SPNEGO provider. The built-in cryptographic routines still require independent review. Windows evidence and remaining acceptance work are maintained in [the qualification record](qualification.md#target-observation-on-2026-12-13).
