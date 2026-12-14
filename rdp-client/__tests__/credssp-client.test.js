/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CredsspClient } from "../src/security/credssp-client.js";
import { createBindingHash } from "../src/security/credssp-binding.js";
import { decodeTsRequest, encodeTsRequest } from "../src/protocol/credssp.js";
import { encodePasswordCredentials } from "../src/protocol/password-credentials.js";

const key = Buffer.from("independent test public key");
const token = Buffer.from("test negotiation token");

const credentialHex = "301da003020101a11604143012a00404024400a10404025500a20404025000";

function fixture(overrides = {}) {
  let steps = 0;
  let disposed = 0;
  let fetched = 0;
  const protectedInputs = [];
  const context = {
    async step() {
      return ++steps === 1
        ? { token, complete: false }
        : { token, complete: true, integrity: true, confidentiality: true };
    },
    async wrap(bytes) {
      protectedInputs.push(bytes);
      return Buffer.concat([Buffer.from([99]), bytes]);
    },
    async unwrap(bytes) {
      assert.equal(bytes[0], 99);
      return Buffer.from(bytes.subarray(1));
    },
    async dispose() {
      disposed++;
    },
    ...overrides,
  };
  const client = new CredsspClient({
    context,
    serverPublicKey: key,
    getCredentials() {
      fetched++;
      return { domain: "D", username: "U", password: "P" };
    },
  });
  return {
    client,
    protectedInputs,
    get disposed() {
      return disposed;
    },
    get fetched() {
      return fetched;
    },
  };
}

async function negotiate(client, version = 6) {
  const first = decodeTsRequest(await client.start());
  assert.equal(first.version, 6);
  return decodeTsRequest(await client.receive(encodeTsRequest({ version, negoTokens: [token] })));
}

function serverBinding(response, valid = true) {
  return encodeTsRequest({
    version: response.version,
    pubKeyAuth: Buffer.concat([
      Buffer.from([99]),
      valid ? createBindingHash("server", response.clientNonce, key) : Buffer.alloc(32),
    ]),
  });
}

test("password delegation uses independently handwritten DER and Unicode bytes", () => {
  assert.equal(
    encodePasswordCredentials({ domain: "D", username: "U", password: "P" }).toString("hex"),
    credentialHex,
  );
  const unicode = encodePasswordCredentials({ username: "中😀", password: "" });
  assert.ok(unicode.includes(Buffer.from("2d4e3dd800de", "hex")));
  assert.throws(() => encodePasswordCredentials({ username: "", password: "P" }), /username/);
  assert.throws(() => encodePasswordCredentials({ username: "\ud800", password: "P" }), /Unicode/);
  assert.throws(
    () => encodePasswordCredentials({ username: "U", password: "x".repeat(32768) }),
    /limit/,
  );
});

for (const version of [5, 6]) {
  test(`CredSSP ${version} binds before fetching credentials and clears sensitive buffers`, async () => {
    const f = fixture();
    const response = await negotiate(f.client, version);
    assert.equal(f.client.state, "binding");
    assert.equal(f.fetched, 0);
    assert.ok(
      response.pubKeyAuth
        .subarray(1)
        .equals(createBindingHash("client", response.clientNonce, key)),
    );
    const final = decodeTsRequest(await f.client.receive(serverBinding(response)));
    assert.equal(final.authInfo.subarray(1).toString("hex"), credentialHex);
    assert.equal(final.negoTokens, undefined);
    assert.equal(final.pubKeyAuth, undefined);
    assert.equal(f.client.state, "credentials-ready");
    assert.equal(f.fetched, 1);
    assert.equal(f.disposed, 1);
    assert.ok(f.protectedInputs.every((bytes) => bytes.every((byte) => byte === 0)));
    await assert.rejects(f.client.receive(serverBinding(response)), /no longer active/);
    await Promise.all([f.client.close(), f.client.close()]);
    assert.equal(f.disposed, 1);
  });
}

test("binding mismatch never requests delegation credentials and disposes once", async () => {
  const f = fixture();
  const response = await negotiate(f.client);
  await assert.rejects(f.client.receive(serverBinding(response, false)), {
    code: "ERR_CREDSSP_BINDING",
  });
  assert.equal(f.fetched, 0);
  assert.equal(f.client.state, "closed");
  await f.client.close();
  assert.equal(f.disposed, 1);
});

for (const response of [
  { version: 4, negoTokens: [token] },
  { version: 6, errorCode: 0x8009030c },
  { version: 6, pubKeyAuth: token },
  { version: 6, negoTokens: [token, token] },
  { version: 6, negoTokens: [token], authInfo: token },
]) {
  test(`reject invalid server exchange ${JSON.stringify(Object.keys(response))} ${response.version}`, async () => {
    const f = fixture();
    await f.client.start();
    await assert.rejects(f.client.receive(encodeTsRequest(response)));
    assert.equal(f.fetched, 0);
    assert.equal(f.disposed, 1);
  });
}

test("requires negotiated confidentiality and integrity", async () => {
  const f = fixture({
    async step() {
      return { token, complete: true, integrity: true, confidentiality: false };
    },
  });
  await assert.rejects(f.client.start(), /integrity and confidentiality/);
  assert.equal(f.disposed, 1);
});

test("close cancels an active provider before disposal and concurrent calls reject", async () => {
  let entered;
  const ready = new Promise((resolve) => {
    entered = resolve;
  });
  const f = fixture({
    step(_, { signal }) {
      entered();
      return new Promise((resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
      );
    },
  });
  const pending = f.client.start();
  const rejected = assert.rejects(pending, { name: "AbortError" });
  await ready;
  await assert.rejects(f.client.start(), { code: "ERR_CREDSSP_BUSY" });
  await Promise.all([f.client.close(), f.client.close(), rejected]);
  assert.equal(f.disposed, 1);
  assert.equal(f.fetched, 0);
});

test("bounds negotiation rounds and rejects server version changes", async () => {
  const f = fixture({
    async step() {
      return { token, complete: false };
    },
  });
  await f.client.start();
  for (let i = 0; i < 32; i++)
    await f.client.receive(encodeTsRequest({ version: 6, negoTokens: [token] }));
  await assert.rejects(
    f.client.receive(encodeTsRequest({ version: 6, negoTokens: [token] })),
    /round limit/,
  );
  assert.equal(f.disposed, 1);
  const other = fixture();
  const response = await negotiate(other.client);
  const changed = decodeTsRequest(serverBinding(response));
  changed.version = 5;
  await assert.rejects(other.client.receive(encodeTsRequest(changed)), /changed version/);
  assert.equal(other.fetched, 0);
});

test("provider protection failure closes without fetching credentials", async () => {
  const f = fixture({
    async unwrap() {
      throw new Error("bad message integrity");
    },
  });
  const response = await negotiate(f.client);
  await assert.rejects(f.client.receive(serverBinding(response)), /bad message integrity/);
  assert.equal(f.fetched, 0);
  assert.equal(f.disposed, 1);
});
