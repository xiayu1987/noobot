/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  decodeSpnegoResponse,
  encodeSpnegoInitial,
  encodeSpnegoResponse,
  ntlmMechanismList,
} from "../protocol/spnego.js";

function clearResult(value) {
  if (Buffer.isBuffer(value)) value.fill(0);
  else value?.token?.fill(0);
}

function validateChallenge(response) {
  if (
    !response.selectedNtlm ||
    ![1, 3].includes(response.state) ||
    !response.token?.length ||
    response.mic
  ) {
    throw new Error("Invalid SPNEGO challenge");
  }
}

export function createSpnegoContext(provider) {
  let state = "new";
  let closed = false;
  let pending;
  let disposal;

  function run(operation, signal) {
    signal?.throwIfAborted();
    if (closed || state === "failed") return Promise.reject(new Error("SPNEGO context closed"));
    if (pending) return Promise.reject(new Error("SPNEGO operation in progress"));
    const result = (async () => {
      try {
        const value = await operation();
        if (closed || signal?.aborted) {
          clearResult(value);
          signal?.throwIfAborted();
          throw new Error("SPNEGO context closed");
        }
        return value;
      } catch (error) {
        if (!closed) state = "failed";
        throw error;
      } finally {
        pending = undefined;
      }
    })();
    pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  return Object.freeze({
    step(token, options = {}) {
      return run(async () => {
        if (state === "new") {
          if (token !== undefined) throw new Error("Unexpected initial SPNEGO token");
          const first = await provider.step(undefined, options);
          if (first.complete || !first.token?.length)
            throw new Error("Invalid initial NTLM negotiation");
          try {
            state = "challenge";
            return { token: encodeSpnegoInitial(first.token), complete: false };
          } finally {
            first.token.fill(0);
          }
        }
        const response = decodeSpnegoResponse(token);
        if (response.state === 2)
          throw Object.assign(new Error("SPNEGO authentication rejected"), {
            code: "ERR_RDP_SECURITY_CONTEXT",
          });
        if (state === "challenge") {
          validateChallenge(response);
          const authentication = await provider.step(response.token, options);
          if (
            !authentication.complete ||
            !authentication.integrity ||
            !authentication.confidentiality ||
            !authentication.token?.length
          ) {
            throw new Error("NTLM message protection required");
          }
          let mic;
          try {
            mic = await provider.mic(ntlmMechanismList(), undefined, options);
            const result = encodeSpnegoResponse(authentication.token, mic);
            state = "confirmation";
            return { token: result, complete: false };
          } finally {
            authentication.token.fill(0);
            mic?.fill(0);
          }
        }
        if (
          state !== "confirmation" ||
          response.state !== 0 ||
          response.token?.length ||
          !response.mic
        ) {
          throw new Error("Invalid SPNEGO confirmation");
        }
        await provider.mic(ntlmMechanismList(), response.mic, options);
        state = "complete";
        return { complete: true, integrity: true, confidentiality: true };
      }, options.signal);
    },
    wrap(bytes, options = {}) {
      return run(() => {
        if (state !== "complete") throw new Error("SPNEGO context incomplete");
        return provider.wrap(bytes, options);
      }, options.signal);
    },
    unwrap(bytes, options = {}) {
      return run(() => {
        if (state !== "complete") throw new Error("SPNEGO context incomplete");
        return provider.unwrap(bytes, options);
      }, options.signal);
    },
    dispose() {
      if (!disposal) {
        closed = true;
        const current = pending;
        disposal = (async () => {
          await current;
          await provider.dispose();
        })();
      }
      return disposal;
    },
  });
}
