/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { getEventListeners, once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import nodeTls, { createSecureContext, TLSSocket } from "node:tls";
import { fileURLToPath } from "node:url";
import { probeAuthentication } from "../src/qualification/authentication.js";
import { inspectRdpCertificate } from "../src/transport/connect.js";
import { decodeCredssp } from "../src/transport/credssp.js";

function certificate() {
  const dir = mkdtempSync(join(tmpdir(), "rdp-qualification-cert-"));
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
const secureContext = createSecureContext(tls);
const publicKey = new X509Certificate(tls.cert).publicKey.export({ type: "pkcs1", format: "der" });

async function fixture(t, handle = () => false) {
  const peers = new Set();
  const errors = [];
  let connections = 0;
  const server = createServer((raw) => {
    connections++;
    peers.add(raw);
    raw.on("close", () => peers.delete(raw));
    raw.on("error", () => {});
    raw.once("data", () => {
      raw.write(Buffer.from("030000130ed000000000000200080002000000", "hex"));
      const peer = new TLSSocket(raw, { isServer: true, secureContext });
      peers.add(peer);
      peer.on("close", () => peers.delete(peer));
      peer.on("error", () => {});
      void (async () => {
        for await (const request of decodeCredssp(peer.iterator({ destroyOnReturn: false }))) {
          if (await handle(request, peer)) break;
        }
      })().catch((error) => errors.push(error));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const peer of peers) peer.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    options: {
      host: "127.0.0.1",
      port: server.address().port,
      serverName: "localhost",
      ca: tls.cert,
      timeoutMs: 2000,
    },
    get connections() {
      return connections;
    },
    errors,
  };
}

test("qualification records a failed handshake then a verified TLS 1.2 connection", async (t) => {
  const f = await fixture(t);
  const original = nodeTls.connect;
  let released = false;
  const code = "ERR_SSL_KEY_USAGE_BIT_INCORRECT";
  const mock = t.mock.method(nodeTls, "connect", (options) => {
    assert.equal(options.ca, f.options.ca);
    assert.equal(options.rejectUnauthorized, true);
    if (f.connections === 1) {
      options.socket.once("close", () => {
        released = true;
      });
      throw Object.assign(new Error("private handshake data"), { code });
    }
    assert.equal(released, true);
    return original(options);
  });
  t.after(() => {
    mock.mock.restore();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();
  const report = await probeAuthentication(f.options);
  assert.equal(report.tls.version, "TLSv1.2");
  const { status, attempts } = report.transportNegotiation;
  assert.equal(status, "verified");
  assert.ok(Object.isFrozen(attempts));
  assert.deepEqual(
    attempts.map((entry) => entry.outcome),
    [
      { status: "failed", reason: code },
      { status: "verified", negotiatedVersion: "TLSv1.2" },
    ],
  );
  assert.doesNotMatch(JSON.stringify(report), /private handshake data/);
});

test("certificate inspection never reports a verified transport", async (t) => {
  const f = await fixture(t);
  const result = await inspectRdpCertificate({ ...f.options, ca: undefined });
  assert.equal(result.trusted, false);
  assert.equal(result.transportNegotiation.status, "inspected");
  assert.equal(result.transportNegotiation.attempts.length, 1);
});

function provider(overrides = {}) {
  let steps = 0;
  let acquired = 0;
  let disposed = 0;
  let fetched = 0;
  const context = {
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
  };
  return {
    createContext() {
      acquired++;
      return context;
    },
    getCredentials() {
      fetched++;
      return { username: "U", password: "P", domain: "D" };
    },
    get acquired() {
      return acquired;
    },
    get disposed() {
      return disposed;
    },
    get fetched() {
      return fetched;
    },
  };
}

test(
  "transport qualification returns verified evidence without claiming authentication",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    const parent = new AbortController();
    const report = await probeAuthentication({ ...f.options, signal: parent.signal });
    assert.equal(report.ok, true);
    assert.equal(report.stage, "transport-verified");
    assert.equal(report.authenticationAccepted, null);
    assert.equal(report.desktopReady, false);
    assert.equal(
      report.tls.certificateFingerprint256,
      new X509Certificate(tls.cert).fingerprint256,
    );
    assert.match(report.tls.version, /^TLSv1\.[23]$/u);
    assert.equal(getEventListeners(parent.signal, "abort").length, 0);
    assert.equal(f.connections, 1);
  },
);

test(
  "delegation qualification uses independent server-binding bytes and disposes the provider",
  { timeout: 5000 },
  async (t) => {
    let delivered;
    const received = new Promise((resolve) => {
      delivered = resolve;
    });
    const f = await fixture(t, (request, peer) => {
      if (request.authInfo) {
        assert.equal(
          request.authInfo.toString("hex"),
          "63301da003020101a11604143012a00404024400a10404025500a20404025000",
        );
        delivered();
        return true;
      }
      if (request.pubKeyAuth) {
        const hash = createHash("sha256")
          .update("CredSSP Server-To-Client Binding Hash\0", "ascii")
          .update(request.clientNonce)
          .update(publicKey)
          .digest();
        peer.write(Buffer.concat([Buffer.from("302aa003020106a323042163", "hex"), hash]));
      } else peer.write(Buffer.from("3010a003020106a10930073005a003040161", "hex"));
      return false;
    });
    const p = provider();
    const report = await probeAuthentication({
      ...f.options,
      createContext: p.createContext,
      getCredentials: p.getCredentials,
    });
    await received;
    assert.equal(report.stage, "delegation-written");
    assert.equal(report.authenticationAccepted, null);
    assert.equal(report.desktopReady, false);
    assert.equal(p.acquired, 1);
    assert.equal(p.fetched, 1);
    assert.equal(p.disposed, 1);
    assert.deepEqual(f.errors, []);
  },
);

for (const [label, options, code] of [
  ["untrusted issuer", { ca: undefined }, "DEPTH_ZERO_SELF_SIGNED_CERT"],
  ["incorrect identity", { serverName: "wrong.example" }, "ERR_TLS_CERT_ALTNAME_INVALID"],
]) {
  test(
    `qualification rejects ${label} before provider acquisition`,
    { timeout: 5000 },
    async (t) => {
      const f = await fixture(t);
      const p = provider();
      await assert.rejects(
        probeAuthentication({
          ...f.options,
          ...options,
          createContext: p.createContext,
          getCredentials: p.getCredentials,
        }),
        (error) => {
          assert.equal(error.report.stage, "transport");
          assert.equal(error.report.transportNegotiation.status, "failed");
          assert.equal(error.report.transportNegotiation.attempts.length, 1);
          assert.equal(error.report.code, code);
          return true;
        },
      );
      assert.equal(p.acquired, 0);
      assert.equal(p.fetched, 0);
      assert.equal(f.connections, 1);
    },
  );
}

for (const mode of ["timeout", "cancel"]) {
  test(
    `qualification ${mode} joins provider cancellation and clears parent listeners`,
    { timeout: 5000 },
    async (t) => {
      const f = await fixture(t);
      const parent = new AbortController();
      const reason = new DOMException("fixture cancelled", "AbortError");
      let entered;
      const entering = new Promise((resolve) => {
        entered = resolve;
      });
      const p = provider({
        step(_, { signal }) {
          entered();
          return new Promise((resolve, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
          );
        },
      });
      const pending = probeAuthentication({
        ...f.options,
        timeoutMs: mode === "timeout" ? 300 : 2000,
        signal: parent.signal,
        createContext: p.createContext,
        getCredentials: p.getCredentials,
      });
      const failed = assert.rejects(pending, (error) => {
        assert.equal(error.report.stage, "delegation");
        assert.equal(
          error.report.code,
          mode === "timeout" ? "ERR_RDP_PROBE_TIMEOUT" : "ERR_RDP_PROBE_CANCELLED",
        );
        if (mode === "cancel") assert.equal(error.cause, reason);
        return true;
      });
      await entering;
      if (mode === "cancel") parent.abort(reason);
      await failed;
      assert.equal(p.disposed, 1);
      assert.equal(p.fetched, 0);
      assert.equal(getEventListeners(parent.signal, "abort").length, 0);
    },
  );
}

test("invalid and pre-cancelled qualification never acquires a provider", async () => {
  const p = provider();
  const options = {
    host: "127.0.0.1",
    port: 1,
    createContext: p.createContext,
    getCredentials: p.getCredentials,
  };
  const parent = new AbortController();
  parent.abort();
  for (const changes of [
    { getCredentials: undefined },
    { timeoutMs: 0 },
    { signal: parent.signal },
  ]) {
    await assert.rejects(probeAuthentication({ ...options, ...changes }), (error) => {
      assert.equal(error.report.stage, "configuration");
      return true;
    });
  }
  assert.equal(p.acquired, 0);
});

const script = fileURLToPath(new URL("../scripts/probe-authentication.js", import.meta.url));
function command(args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [script, ...args], { timeout: 5000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ code: error?.code ?? 0, stdout, stderr });
    });
  });
}

test("CLI rejects unknown options, invalid numbers and missing host without leaking arguments", async () => {
  for (const args of [
    [],
    ["--password", "fixture-private-value"],
    ["--host", "localhost", "--port", "1e3"],
  ]) {
    const result = await command(args);
    assert.equal(result.code, 1);
    assert.equal(JSON.parse(result.stdout).stage, "configuration");
    assert.equal(result.stdout.includes("fixture-private-value"), false);
    assert.equal(result.stderr, "");
  }
  assert.match((await command(["--help"])).stdout, /Usage:/u);
});

test(
  "CLI reports TLS evidence and defers provider loading until trust passes",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const dir = mkdtempSync(join(tmpdir(), "rdp-probe-cli-"));
    t.after(() => rmSync(dir, { recursive: true }));
    const ca = join(dir, "ca.pem");
    writeFileSync(ca, tls.cert);
    const args = [
      "--host",
      f.options.host,
      "--port",
      String(f.options.port),
      "--server-name",
      "localhost",
    ];
    const verified = await command([...args, "--ca", ca]);
    assert.equal(verified.code, 0);
    assert.equal(JSON.parse(verified.stdout).stage, "transport-verified");
    const rejected = await command([...args, "--provider", join(dir, "nonexistent-provider.mjs")]);
    assert.equal(rejected.code, 1);
    assert.equal(JSON.parse(rejected.stdout).code, "DEPTH_ZERO_SELF_SIGNED_CERT");
  },
);

test("CLI redacts arbitrary provider error messages and codes", { timeout: 10000 }, async (t) => {
  const f = await fixture(t);
  const dir = mkdtempSync(join(tmpdir(), "rdp-probe-private-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const ca = join(dir, "ca.pem");
  const path = join(dir, "provider.mjs");
  writeFileSync(ca, tls.cert);
  writeFileSync(
    path,
    `export function createContext() { return {
    step() { throw Object.assign(new Error("fixture-private-value"), {code:"fixture-private-value"}); },
    wrap() {}, unwrap() {}, dispose() {}
  }; }
  export function getCredentials() { throw new Error("Must not fetch credentials"); }
  `,
  );
  const result = await command([
    "--host",
    f.options.host,
    "--port",
    String(f.options.port),
    "--server-name",
    "localhost",
    "--ca",
    ca,
    "--provider",
    path,
  ]);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stdout).stage, "delegation");
  assert.equal(JSON.parse(result.stdout).code, "ERR_RDP_PROBE_FAILED");
  assert.equal(result.stdout.includes("fixture-private-value"), false);
  assert.equal(result.stderr, "");
});
