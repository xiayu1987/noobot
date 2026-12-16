/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { getEventListeners, once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { createServer } from "node:net";
import test from "node:test";
import tls from "node:tls";
import { connectRdpTransport } from "../src/transport/connect.js";
import { advanceNegotiation, startNegotiation } from "../src/transport/negotiation-protocol.js";

const host = "127.0.0.1";

test("only confirmed release allows another attempt and terminal states reject events", () => {
  const outcome = { status: "failed", reason: "ERR_SSL_KEY_USAGE_BIT_INCORRECT" };
  const reject = (state, phase) =>
    advanceNegotiation(state, { type: "rejected", attempt: { phase, outcome } });
  const released = { type: "released" };
  const initial = startNegotiation();
  assert.throws(() => advanceNegotiation(initial, released));
  const releasing = reject(initial, "tls");
  const next = advanceNegotiation(releasing, released);
  assert.equal(next.profile.maxVersion, "TLSv1.2");
  for (const state of [reject(initial, "certificate"), reject(next, "tls")]) {
    assert.equal(advanceNegotiation(state, released).status, "failed");
  }
  for (const event of [
    { type: "release_failed" },
    { ...released, interruption: "timed_out" },
    { ...released, interruption: "cancelled" },
  ]) {
    const terminal = advanceNegotiation(releasing, event);
    assert.equal(terminal.status, event.interruption ?? event.type);
    assert.throws(() => advanceNegotiation(terminal, released));
  }
});

test("only TLS key usage errors retry once with TLS 1.2 and unchanged trust", async (t) => {
  const server = createServer((socket) => {
    socket.once("data", () => {
      socket.write(Buffer.from("030000130ed000000000000200080002000000", "hex"));
    });
  });
  server.listen(0, host);
  await once(server, "listening");
  let code = "ERR_SSL_KEY_USAGE_BIT_INCORRECT";
  let onClose;
  const attempts = [];
  const connect = t.mock.method(tls, "connect", (options) => {
    attempts.push(options);
    if (onClose) options.socket.once("close", onClose);
    throw Object.assign(new Error("handshake failed"), { code });
  });
  t.after(() => {
    connect.mock.restore();
    syncBuiltinESMExports();
    server.close();
  });
  syncBuiltinESMExports();
  const options = { host, port: server.address().port, timeoutMs: 3000 };
  await assert.rejects(connectRdpTransport(options), (error) => {
    assert.equal(error.code, code);
    const { status, attempts: history } = error.transportNegotiation;
    assert.equal(status, "failed");
    assert.deepEqual(
      history.map((entry) => entry.profile),
      ["standard", "tls12"],
    );
    assert.deepEqual(
      history.map((entry) => entry.outcome.reason),
      [code, code],
    );
    return true;
  });
  assert.deepEqual(
    attempts.map((item) => item.maxVersion),
    [undefined, "TLSv1.2"],
  );
  for (const attempt of attempts) {
    assert.equal(attempt.minVersion, "TLSv1.2");
    assert.equal(attempt.rejectUnauthorized, true);
    assert.ok(attempt.socket.destroyed);
  }
  code = "CERT_HAS_EXPIRED";
  await assert.rejects(connectRdpTransport(options), { code });
  assert.equal(attempts.length, 3);
  code = "ERR_SSL_KEY_USAGE_BIT_INCORRECT";
  const disposal = new Error("release failed");
  onClose = function () {
    this.emit("error", disposal);
  };
  await assert.rejects(connectRdpTransport(options), (error) => {
    assert.equal(error.transportNegotiation.status, "release_failed");
    assert.equal(error.errors[0].code, code);
    assert.equal(error.errors[1].errors[0], disposal);
    return true;
  });
  assert.equal(attempts.length, 4);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  onClose = () => {
    now += options.timeoutMs;
  };
  await assert.rejects(connectRdpTransport(options), (error) => {
    assert.equal(error.name, "TimeoutError");
    assert.equal(error.transportNegotiation.status, "timed_out");
    assert.equal(error.transportNegotiation.attempts[0].outcome.reason, code);
    return true;
  });
  assert.equal(attempts.length, 5);
});

test("pre-cancelled negotiation preserves the caller reason", async () => {
  const signal = AbortSignal.abort(new Error("disposed"));
  await assert.rejects(
    connectRdpTransport({ host, port: 1, timeoutMs: 1000, signal }),
    (error) => error === signal.reason,
  );
});

for (const stage of ["X.224", "TLS"]) {
  test(`cancel during ${stage} releases peer and listener`, { timeout: 5000 }, async (t) => {
    const controller = new AbortController();
    const { signal } = controller;
    const closed = Promise.withResolvers();
    let peer;
    const server = createServer((socket) => {
      peer = socket;
      socket.once("close", closed.resolve);
      socket.once("data", () => {
        if (stage === "X.224") return controller.abort();
        socket.once("data", () => controller.abort());
        socket.write(Buffer.from("030000130ed000000000000200080002000000", "hex"));
      });
    });
    t.after(() => {
      controller.abort();
      peer?.destroy();
      return new Promise((resolve) => server.close(resolve));
    });
    server.listen(0, host);
    await once(server, "listening");
    const results = [];
    const options = { host, port: server.address().port, timeoutMs: 30000, signal };
    await assert.rejects(
      connectRdpTransport(options, (result) => results.push(result)),
      (error) => signal.aborted && error === signal.reason,
    );
    assert.equal(results.length, 1);
    assert.equal(results[0].status, "cancelled");
    await closed.promise;
    assert.equal(getEventListeners(signal, "abort").length, 0);
  });
}
