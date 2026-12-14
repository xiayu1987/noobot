/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { encodePasswordCredentials } from "../protocol/password-credentials.js";
import { createSpnegoContext } from "./spnego-context.js";
import { mac, md4, requireSecurity } from "./ntlm-crypto.js";
import { authenticate, negotiate } from "./ntlm-handshake.js";
import { isFunction } from "@noobot/shared/value";

async function identity(getCredentials, signal) {
  const values = await getCredentials({ signal });
  signal?.throwIfAborted();
  encodePasswordCredentials(values).fill(0);
  const { domain = "", username, password } = values;
  if (!password.length) throw new TypeError("NTLM requires a nonempty password");
  if ([domain, username, password].some((value) => value.includes("\0"))) {
    throw new TypeError("NTLM credentials cannot contain NUL characters");
  }
  const secret = Buffer.from(password, "utf16le");
  let digest;
  try {
    digest = md4(secret);
    return {
      domain: Buffer.from(domain, "utf16le"),
      username: Buffer.from(username, "utf16le"),
      key: mac(digest, Buffer.from(username.toUpperCase() + domain, "utf16le")),
    };
  } finally {
    secret.fill(0);
    digest?.fill(0);
  }
}

export async function createNtlmContext({ serverName, getCredentials, signal }) {
  signal?.throwIfAborted();
  if (typeof serverName !== "string" || !serverName || /[\s\0@/\\]/u.test(serverName)) {
    throw new TypeError("NTLM server identity required");
  }
  if (!isFunction(getCredentials)) throw new TypeError("Credential source required");
  const { domain, username, key } = await identity(getCredentials, signal);
  let send, receive;
  function check(options, message) {
    signal?.throwIfAborted();
    options.signal?.throwIfAborted();
    requireSecurity(Buffer.isBuffer(message) && message.length > 0 && message.length <= 1048576);
  }
  return createSpnegoContext({
    async step(packet, options) {
      signal?.throwIfAborted();
      options.signal?.throwIfAborted();
      if (packet === undefined) return { token: negotiate(), complete: false };
      try {
        const result = authenticate(packet, { serverName, domain, username, key });
        send = result.send;
        receive = result.receive;
        return { token: result.token, complete: true, confidentiality: true, integrity: true };
      } finally {
        key.fill(0);
      }
    },
    async mic(message, signature, options) {
      check(options, message);
      return (signature === undefined ? send : receive).mic(message, signature);
    },
    async wrap(message, options) {
      check(options, message);
      return send.wrap(message);
    },
    async unwrap(message, options) {
      check(options, message);
      return receive.unwrap(message);
    },
    dispose() {
      key.fill(0);
      send?.dispose();
      receive?.dispose();
    },
  });
}
