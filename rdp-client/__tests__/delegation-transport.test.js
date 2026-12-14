/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once, getEventListeners } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { connect, createServer } from "node:tls";
import { delegateRdpCredentials } from "../src/transport/delegate.js";
import { decodeCredssp } from "../src/transport/credssp.js";
import { encodeTsRequest } from "../src/protocol/credssp.js";
import { createBindingHash, extractCertificatePublicKey } from "../src/security/credssp-binding.js";

function certificate() {
  const dir = mkdtempSync(join(tmpdir(), "rdp-delegate-"));
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-nodes",
        "-newkey",
        "rsa:2048",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
        "-keyout",
        join(dir, "key"),
        "-out",
        join(dir, "cert"),
      ],
      { stdio: "ignore" },
    );
    return { key: readFileSync(join(dir, "key")), cert: readFileSync(join(dir, "cert")) };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const tls = certificate();
const key = extractCertificatePublicKey(tls.cert);
const nextPdu = Buffer.from("0300000702f080", "hex");

function provider(overrides = {}) {
  let steps = 0;
  let disposed = 0;
  let fetched = 0;
  return {
    context: {
      step() {
        return ++steps === 1
          ? { token: Buffer.from("first"), complete: false }
          : { token: Buffer.from("last"), complete: true, integrity: true, confidentiality: true };
      },
      wrap(bytes) {
        return Buffer.concat([Buffer.from([99]), bytes]);
      },
      unwrap(bytes) {
        return Buffer.from(bytes.subarray(1));
      },
      dispose() {
        disposed++;
      },
      ...overrides,
    },
    getCredentials() {
      fetched++;
      return { domain: "D", username: "U", password: "P" };
    },
    get disposed() {
      return disposed;
    },
    get fetched() {
      return fetched;
    },
  };
}

async function fixture(t, handle) {
  let peer;
  let serverError;
  const server = createServer(tls, (connection) => {
    peer = connection;
    connection.on("error", () => {});
    void (async () => {
      for await (const request of decodeCredssp(connection.iterator({ destroyOnReturn: false }))) {
        if (await handle(request, connection)) break;
      }
    })().catch((error) => {
      serverError = error;
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const socket = connect({
    host: "127.0.0.1",
    port: server.address().port,
    servername: "localhost",
    ca: tls.cert,
    rejectUnauthorized: true,
  });
  t.after(async () => {
    socket.destroy();
    peer?.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  await once(socket, "secureConnect");
  return {
    socket,
    get serverError() {
      return serverError;
    },
  };
}

function options(p, extra = {}) {
  return {
    createContext: () => p.context,
    getCredentials: p.getCredentials,
    timeoutMs: 2000,
    ...extra,
  };
}

for (const fragmented of [false, true]) {
  test(
    `TLS delegation preserves following RDP bytes, fragmented=${fragmented}`,
    { timeout: 5000 },
    async (t) => {
      let delivered;
      const received = new Promise((resolve) => {
        delivered = resolve;
      });
      const f = await fixture(t, async (request, peer) => {
        if (request.authInfo) {
          assert.equal(
            request.authInfo.subarray(1).toString("hex"),
            "301da003020101a11604143012a00404024400a10404025500a20404025000",
          );
          delivered();
          return true;
        }

        const packet = request.pubKeyAuth
          ? Buffer.concat([
              encodeTsRequest({
                version: 6,
                pubKeyAuth: Buffer.concat([
                  Buffer.from([99]),
                  createBindingHash("server", request.clientNonce, key),
                ]),
              }),
              nextPdu,
            ])
          : Buffer.from("3010a003020106a10930073005a003040161", "hex");
        if (fragmented) {
          for (const byte of packet) {
            await new Promise((resolve, reject) =>
              peer.write(Buffer.from([byte]), (error) => (error ? reject(error) : resolve())),
            );
          }
        } else peer.write(packet);
        return false;
      });
      const p = provider();
      const parent = new AbortController();
      const counts = Object.fromEntries(
        ["error", "end", "close", "readable"].map((event) => [
          event,
          f.socket.listenerCount(event),
        ]),
      );
      await delegateRdpCredentials(f.socket, options(p, { signal: parent.signal }));
      await received;
      const parts = [];
      let length = 0;
      while (length < nextPdu.length) {
        const bytes = f.socket.read(
          Math.min(nextPdu.length - length, f.socket.readableLength) || 1,
        );
        if (bytes) {
          parts.push(bytes);
          length += bytes.length;
        } else await once(f.socket, "readable");
      }
      assert.deepEqual(Buffer.concat(parts), nextPdu);
      assert.equal(f.socket.destroyed, false);
      let reacquired = false;
      await assert.rejects(
        delegateRdpCredentials(
          f.socket,
          options(p, {
            createContext() {
              reacquired = true;
              throw new Error("Unexpected repeated authentication");
            },
          }),
        ),
        { code: "ERR_CREDSSP_REUSE" },
      );
      assert.equal(reacquired, false);
      assert.equal(f.socket.destroyed, false);
      assert.equal(p.disposed, 1);
      assert.equal(p.fetched, 1);
      assert.equal(getEventListeners(parent.signal, "abort").length, 0);
      for (const [event, count] of Object.entries(counts))
        assert.equal(f.socket.listenerCount(event), count);
      assert.equal(f.serverError, undefined);
    },
  );
}

for (const mode of ["timeout", "cancel", "eof", "oversized", "binding", "rejected"]) {
  test(`TLS delegation releases resources on ${mode}`, { timeout: 5000 }, async (t) => {
    const parent = new AbortController();
    const reason = new Error("caller cancelled");
    const f = await fixture(t, async (request, peer) => {
      if (mode === "timeout") peer.write(Buffer.from("3010a003020106", "hex"));
      if (mode === "cancel") parent.abort(reason);
      if (mode === "eof") peer.end(Buffer.from("300a", "hex"));
      if (mode === "oversized") peer.write(Buffer.from("3083100000", "hex"));
      if (mode === "rejected") peer.write(encodeTsRequest({ version: 6, errorCode: 0x8009030c }));
      if (mode === "binding")
        peer.write(
          request.pubKeyAuth
            ? encodeTsRequest({ version: 6, pubKeyAuth: Buffer.alloc(33, 99) })
            : encodeTsRequest({ version: 6, negoTokens: [Buffer.from("challenge")] }),
        );
      return false;
    });
    const p = provider();
    const expected =
      mode === "cancel"
        ? (error) => error === reason
        : mode === "timeout"
          ? { name: "TimeoutError" }
          : mode === "binding"
            ? { code: "ERR_CREDSSP_BINDING" }
            : mode === "rejected"
              ? { code: "ERR_CREDSSP_AUTHENTICATION" }
              : /Truncated|closed|limit/;
    await assert.rejects(
      delegateRdpCredentials(
        f.socket,
        options(p, {
          signal: parent.signal,
          timeoutMs: mode === "timeout" ? 30 : 2000,
        }),
      ),
      expected,
    );
    assert.equal(f.socket.destroyed, true);
    assert.equal(p.disposed, 1);
    assert.equal(p.fetched, 0);
    assert.equal(getEventListeners(parent.signal, "abort").length, 0);
  });
}

test(
  "transport timeout cancels and joins an in-flight security provider",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t, () => false);
    let aborted = false;
    const p = provider({
      step(_, { signal }) {
        return new Promise((resolve, reject) =>
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(signal.reason);
            },
            { once: true },
          ),
        );
      },
    });
    await assert.rejects(delegateRdpCredentials(f.socket, options(p, { timeoutMs: 30 })), {
      name: "TimeoutError",
    });
    assert.equal(aborted, true);
    assert.equal(p.disposed, 1);
    assert.equal(f.socket.destroyed, true);
  },
);

test("invalid transport options and pre-cancellation do not acquire a context", async () => {
  let acquired = false;
  const p = provider();
  const opts = options(p, {
    createContext() {
      acquired = true;
      return p.context;
    },
  });
  await assert.rejects(delegateRdpCredentials({}, opts), /Authorized/);
  const parent = new AbortController();
  parent.abort(new Error("already cancelled"));
  await assert.rejects(
    delegateRdpCredentials({}, { ...opts, signal: parent.signal }),
    /already cancelled/,
  );
  assert.equal(acquired, false);
});

test(
  "concurrent delegation cannot acquire a second context or cancel its owner",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t, () => false);
    const parent = new AbortController();
    const reason = new Error("owner cancelled");
    let acquisitions = 0;
    const p = provider();
    const first = delegateRdpCredentials(
      f.socket,
      options(p, {
        signal: parent.signal,
        createContext({ signal }) {
          acquisitions++;
          return new Promise((resolve) =>
            signal.addEventListener("abort", () => resolve(p.context), { once: true }),
          );
        },
      }),
    );
    const stopped = assert.rejects(first, (error) => error === reason);
    try {
      await assert.rejects(
        delegateRdpCredentials(
          f.socket,
          options(p, {
            createContext() {
              acquisitions++;
              throw new Error("Unexpected concurrent authentication");
            },
          }),
        ),
        { code: "ERR_CREDSSP_REUSE" },
      );
      assert.equal(acquisitions, 1);
      assert.equal(f.socket.destroyed, false);
    } finally {
      parent.abort(reason);
      await stopped;
    }
    assert.equal(p.disposed, 1);
    assert.equal(p.fetched, 0);
    assert.equal(getEventListeners(parent.signal, "abort").length, 0);
  },
);

test(
  "half-closed TLS rejects before acquiring an authentication context",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t, () => false);
    f.socket.end();
    let acquired = false;
    const p = provider();
    await assert.rejects(
      delegateRdpCredentials(
        f.socket,
        options(p, {
          createContext() {
            acquired = true;
            throw new Error("Unexpected context acquisition after TLS end");
          },
        }),
      ),
      /Authorized client TLS transport required/,
    );
    assert.equal(acquired, false);
    assert.equal(p.disposed, 0);
  },
);
