/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomBytes } from "node:crypto";
import { decodeTsRequest, encodeTsRequest } from "../protocol/credssp.js";
import { MAX_DER_MESSAGE } from "../protocol/der.js";
import { encodePasswordCredentials } from "../protocol/password-credentials.js";
import { createBindingHash, verifyServerBinding } from "./credssp-binding.js";
import { isFunction } from "@noobot/shared/value";

function requireBytes(value) {
  if (!Buffer.isBuffer(value) || !value.length || value.length > MAX_DER_MESSAGE) {
    throw new TypeError("Invalid CredSSP security-context bytes");
  }
  return value;
}

export class CredsspClient {
  #context;
  #getCredentials;
  #key;
  #nonce;
  #version;
  #state = "new";
  #rounds = 0;
  #busy = false;
  #lifetime = new AbortController();
  #pending = Promise.resolve();
  #disposal;

  constructor({ context, serverPublicKey, getCredentials }) {
    for (const method of ["step", "wrap", "unwrap", "dispose"]) {
      if (!isFunction(context?.[method])) {
        throw new TypeError("CredSSP security context required");
      }
    }
    requireBytes(serverPublicKey);
    if (!isFunction(getCredentials)) throw new TypeError("Credential source required");
    this.#key = Buffer.from(serverPublicKey);
    this.#context = context;
    this.#getCredentials = getCredentials;
  }

  get state() {
    return this.#state;
  }

  start() {
    return this.#run(async () => {
      if (this.#state !== "new") throw new Error("CredSSP already started");
      const result = await this.#step();
      if (result.complete) throw new Error("CredSSP context completed before server negotiation");
      this.#state = "negotiating";
      return encodeTsRequest({ version: 6, negoTokens: [requireBytes(result.token)] });
    });
  }

  receive(packet) {
    return this.#run(async () => {
      if (this.#state !== "negotiating" && this.#state !== "binding") {
        throw new Error("Unexpected CredSSP response");
      }
      if (++this.#rounds > 32) throw new Error("CredSSP negotiation round limit exceeded");
      const request = decodeTsRequest(packet);
      if (request.errorCode) {
        throw Object.assign(new Error("CredSSP server rejected authentication"), {
          code: "ERR_CREDSSP_AUTHENTICATION",
          status: request.errorCode,
        });
      }
      if (request.version < 5) throw new Error("CredSSP requires version 5 or later");
      if (this.#version !== undefined && request.version !== this.#version) {
        throw new Error("CredSSP server changed version");
      }
      this.#version = request.version;
      if (request.authInfo !== undefined || request.clientNonce !== undefined) {
        throw new Error("Unexpected CredSSP server fields");
      }
      if (request.negoTokens !== undefined && request.negoTokens.length !== 1) {
        throw new Error("Expected one SPNEGO token per CredSSP exchange");
      }
      return this.#state === "negotiating"
        ? this.#negotiate(request)
        : this.#verifyBinding(request);
    });
  }

  async #step(token) {
    const result = await this.#context.step(token, { signal: this.#lifetime.signal });
    this.#lifetime.signal.throwIfAborted();
    if (!result || typeof result.complete !== "boolean") {
      throw new TypeError("Invalid CredSSP context result");
    }
    if (result.token !== undefined) requireBytes(result.token);
    if (result.complete && (result.integrity !== true || result.confidentiality !== true)) {
      throw new Error("CredSSP requires context integrity and confidentiality");
    }
    return result;
  }

  async #negotiate(request) {
    if (request.pubKeyAuth !== undefined || request.negoTokens === undefined) {
      throw new Error("Unexpected CredSSP negotiation fields");
    }
    const result = await this.#step(requireBytes(request.negoTokens[0]));
    const response = { version: this.#version };
    if (result.token !== undefined) response.negoTokens = [result.token];
    if (!result.complete) {
      if (!response.negoTokens) throw new Error("CredSSP negotiation made no progress");
      return encodeTsRequest(response);
    }
    this.#nonce = randomBytes(32);
    const binding = createBindingHash("client", this.#nonce, this.#key);
    try {
      response.pubKeyAuth = requireBytes(
        await this.#context.wrap(binding, { signal: this.#lifetime.signal }),
      );
      this.#lifetime.signal.throwIfAborted();
      response.clientNonce = this.#nonce;
      const packet = encodeTsRequest(response);
      this.#state = "binding";
      return packet;
    } finally {
      binding.fill(0);
    }
  }

  async #verifyBinding(request) {
    requireBytes(request.pubKeyAuth);
    if (request.negoTokens) {
      const result = await this.#step(requireBytes(request.negoTokens[0]));
      if (!result.complete || result.token !== undefined) {
        throw new Error("Unexpected final CredSSP context token");
      }
    }
    const binding = requireBytes(
      await this.#context.unwrap(request.pubKeyAuth, { signal: this.#lifetime.signal }),
    );
    try {
      this.#lifetime.signal.throwIfAborted();
      verifyServerBinding(binding, this.#nonce, this.#key);
    } finally {
      binding.fill(0);
    }

    const values = await this.#getCredentials({ signal: this.#lifetime.signal });
    this.#lifetime.signal.throwIfAborted();
    const credentials = encodePasswordCredentials(values);
    try {
      const authInfo = requireBytes(
        await this.#context.wrap(credentials, { signal: this.#lifetime.signal }),
      );
      this.#lifetime.signal.throwIfAborted();
      const packet = encodeTsRequest({ version: this.#version, authInfo });
      this.#state = "credentials-ready";
      return packet;
    } finally {
      credentials.fill(0);
    }
  }

  #stop(reason) {
    this.#state = "closed";
    if (!this.#lifetime.signal.aborted) this.#lifetime.abort(reason);
  }

  #dispose() {
    if (!this.#disposal) {
      this.#key.fill(0);
      this.#nonce?.fill(0);
      this.#getCredentials = undefined;
      const context = this.#context;
      this.#context = undefined;
      this.#disposal = Promise.resolve().then(() => context.dispose());
    }
    return this.#disposal;
  }

  #isTerminal() {
    return this.#state === "closed" || this.#state === "credentials-ready";
  }

  async #finishOperation() {
    try {
      if (this.#isTerminal()) await this.#dispose();
    } finally {
      this.#busy = false;
    }
  }

  #run(operation) {
    if (this.#busy) {
      return Promise.reject(
        Object.assign(new Error("CredSSP operation in progress"), {
          code: "ERR_CREDSSP_BUSY",
        }),
      );
    }
    if (this.#isTerminal()) {
      return Promise.reject(new Error("CredSSP exchange is no longer active"));
    }
    this.#busy = true;
    const pending = (async () => {
      try {
        return await operation();
      } catch (error) {
        this.#stop(error);
        throw error;
      } finally {
        await this.#finishOperation();
      }
    })();

    this.#pending = pending.then(
      () => undefined,
      () => undefined,
    );
    return pending;
  }

  async close(reason = new DOMException("CredSSP exchange closed", "AbortError")) {
    this.#stop(reason);
    await this.#pending;
    await this.#dispose();
  }
}
