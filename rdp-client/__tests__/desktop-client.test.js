/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once, getEventListeners } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createSecureContext, TLSSocket } from "node:tls";
import { connectDesktop } from "@noobot/rdp-client";
import { decodeTsRequest } from "../src/protocol/credssp.js";

const hex = (value) => Buffer.from(value, "hex");
const directory = mkdtempSync(join(tmpdir(), "rdp-desktop-cert-"));
let tls;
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
      join(directory, "key"),
      "-out",
      join(directory, "cert"),
    ],
    { stdio: "ignore" },
  );
  tls = { key: readFileSync(join(directory, "key")), cert: readFileSync(join(directory, "cert")) };
} finally {
  rmSync(directory, { recursive: true });
}
const secureContext = createSecureContext(tls);
const publicKey = new X509Certificate(tls.cert).publicKey.export({ type: "pkcs1", format: "der" });

const mcsResponse = hex(
  "02f0807f665a0a0100020100301a020122020102020100020101020100020101020300fff80201020436000500147c00012a14760a01010001c0004d63446e20010c0c001100080002000000020c0c000000000000000000030c0800eb030000",
);
function tpkt(payload) {
  const header = hex("03000000");
  header.writeUInt16BE(payload.length + 4, 2);
  return Buffer.concat([header, payload]);
}
function indication(payload) {
  assert.ok(payload.length < 32768);
  const length =
    payload.length < 128
      ? Buffer.from([payload.length])
      : Buffer.from([0x80 | (payload.length >> 8), payload.length & 255]);
  return tpkt(Buffer.concat([hex("02f08068000103eb70"), length, payload]));
}
function share(type, payload) {
  const header = hex("00001700ea03ea0301000002000000000000");
  header.writeUInt16LE(payload.length + 18);
  header.writeUInt16LE(payload.length + 18, 12);
  header[14] = type;
  return indication(Buffer.concat([header, payload]));
}
function demand(refresh) {
  const general = hex("010018000100030000020000000000000000000000000100");
  general[22] = Number(refresh);
  const body = Buffer.concat([
    hex("ea030100040090005244500003000000"),
    general,
    hex("02001c00180001000100010004000200000001000100000001000000"),
    hex("0d005800110000000904000004000000000000000c000000" + "00".repeat(64)),
    Buffer.alloc(4),
  ]);
  const control = hex("00001100ea03");
  control.writeUInt16LE(body.length + 6);
  return indication(Buffer.concat([control, body]));
}
function bitmap(partial = false) {
  return share(
    2,
    Buffer.concat([
      hex(
        partial
          ? "01000100000000000300000004000100180000000c00"
          : "01000100000000000300010004000200180000001800",
      ),
      hex("0000ff00ff00ff0000ffffff"),
      ...(partial ? [] : [hex("ffffff0000000000ff00ff00")]),
    ]),
  );
}

async function fixture(
  t,
  { refresh = true, frame = "full", finalize = true, sessionSelection = false } = {},
) {
  const peers = new Set();
  const errors = [];
  const inputs = [];
  const reached = Promise.withResolvers();
  const refreshed = Promise.withResolvers();
  let connections = 0;
  let refreshes = 0;
  let disposed = 0;
  let desktopPeer;
  let credentialReads = 0;
  const server = createServer((raw) => {
    let inputSynchronized = false;
    connections++;
    peers.add(raw);
    raw.on("close", () => peers.delete(raw));
    raw.on("error", () => {});
    raw.once("data", () => {
      raw.write(hex("030000130ed000000000000200080002000000"));
      const peer = new TLSSocket(raw, { isServer: true, secureContext });
      desktopPeer = peer;
      peers.add(peer);
      peer.on("close", () => peers.delete(peer));
      peer.on("error", () => {});
      const iterator = peer.iterator({ destroyOnReturn: false });
      let pending = Buffer.alloc(0);
      async function read(count) {
        while (pending.length < count) {
          const item = await iterator.next();
          if (item.done) return undefined;
          pending = Buffer.concat([pending, item.value]);
        }
        const value = pending.subarray(0, count);
        pending = pending.subarray(count);
        return value;
      }
      async function packet() {
        const prefix = await read(2);
        if (!prefix) return undefined;
        if (prefix[0] === 3) {
          const length = await read(2);
          return read(length.readUInt16BE() - 4);
        }
        assert.equal(prefix[0], 48);
        assert.ok(prefix[1] < 128, "Synthetic CredSSP packets use short lengths");
        return Buffer.concat([prefix, await read(prefix[1])]);
      }
      void (async () => {
        for (;;) {
          const bytes = await packet();
          if (!bytes) return;
          const request = decodeTsRequest(bytes);
          if (request.authInfo) break;
          if (request.pubKeyAuth) {
            const hash = createHash("sha256")
              .update("CredSSP Server-To-Client Binding Hash\0", "ascii")
              .update(request.clientNonce)
              .update(publicKey)
              .digest();
            peer.write(Buffer.concat([hex("302aa003020106a323042163"), hash]));
          } else peer.write(hex("3010a003020106a10930073005a003040161"));
        }
        let joined = 0;
        let desktopReadyAt;
        for (;;) {
          const bytes = await packet();
          if (!bytes) return;
          if (bytes[3] === 0x7f) peer.write(tpkt(mcsResponse));
          else if (bytes[3] === 0x28) peer.write(tpkt(hex("02f0802e000003")));
          else if (bytes[3] === 0x38) {
            const id = bytes.subarray(6, 8);
            peer.write(tpkt(Buffer.concat([hex("02f0803e000003"), id, id])));
            joined++;
          } else if (bytes[3] === 0x64) {
            assert.equal(joined, 2);
            const offset = bytes[9] & 128 ? 11 : 10;
            const body = bytes.subarray(offset);
            if (body.readUInt32LE() === 0x40) {
              peer.write(indication(hex("80000000ff031000070000000200000004000000")));
              peer.write(demand(refresh));
            } else if ((body.readUInt16LE(2) & 15) === 7) {
              assert.equal(
                body.readUInt16LE(12),
                body.length - 18,
                "Client uncompressedLength counts payload only",
              );
              const type = body[14];
              if (type === 39) {
                reached.resolve();
                if (sessionSelection) {
                  peer.write(
                    share(
                      38,
                      Buffer.concat([
                        hex("0300000012000200000008000000fbffffff78563412"),
                        Buffer.alloc(570),
                      ]),
                    ),
                  );
                  continue;
                }
                if (!finalize) continue;
                peer.write(share(31, hex("0100ec03")));
                peer.write(share(20, hex("0400000000000000")));
                peer.write(share(20, hex("0200ec03ea030000")));
                const finalized = share(40, hex("0000000003000400"));
                peer.write(
                  frame === "early-logon"
                    ? Buffer.concat([finalized, share(38, hex("01000000"))])
                    : finalized,
                );
                if (!refresh && frame !== "none") peer.write(bitmap(frame === "partial"));
              } else if (type === 28 && body.readUInt16LE(26) === 0) {
                assert.equal(inputSynchronized, false);
                assert.equal(body.subarray(18).toString("hex"), "01000000000000000000000000000000");
                inputSynchronized = true;
              } else if (type === 33) {
                assert.ok(inputSynchronized, "Expected input synchronization before refresh");
                refreshes++;
                assert.equal(body.subarray(18).toString("hex"), "010000000000000003000100");
                refreshed.resolve();
                if (frame === "no-logon" && refreshes < 3) continue;
                if (frame === "delayed-logon" && refreshes < 3) {
                  if (refreshes === 2) peer.write(share(38, hex("01000000")));
                  continue;
                }
                if (frame === "delayed-desktop") {
                  if (refreshes === 1) {
                    desktopReadyAt = performance.now() + 250;
                    peer.write(share(38, hex("01000000")));
                  } else if (performance.now() >= desktopReadyAt) peer.write(bitmap(false));
                  continue;
                }
                if (frame === "duplicate-logon") {
                  if (refreshes === 1) {
                    const notice = share(38, hex("01000000"));
                    peer.write(Buffer.concat([notice, notice]));
                  }
                  continue;
                }
                if (refreshes === 1 && frame === "late-logon")
                  peer.write(share(38, hex("01000000")));
                if (refreshes === 1 && ["early-logon", "late-logon"].includes(frame)) continue;
                if (frame !== "none") peer.write(bitmap(frame === "partial"));
              } else if (type === 28) inputs.push(Buffer.from(body.subarray(18)));
            }
          }
        }
      })().catch((error) => {
        if (!peer.destroyed) errors.push(error);
        peer.destroy();
      });
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const peer of peers) peer.destroy();
    await new Promise((resolve) => server.close(resolve));
    assert.deepEqual(errors, []);
  });
  return {
    options: {
      host: "127.0.0.1",
      port: server.address().port,
      serverName: "localhost",
      ca: tls.cert,
      timeoutMs: 2000,
      idleMs: 5000,
      getCredentials() {
        credentialReads++;
        return { username: "fixture-user", password: "fixture-password" };
      },
      createContext() {
        let steps = 0;

        return {
          step() {
            return ++steps === 1
              ? { token: Buffer.from("first"), complete: false }
              : {
                  token: Buffer.from("last"),
                  complete: true,
                  integrity: true,
                  confidentiality: true,
                };
          },
          wrap: (bytes) => Buffer.concat([Buffer.from([99]), bytes]),
          unwrap: (bytes) => Buffer.from(bytes.subarray(1)),
          dispose() {
            disposed++;
          },
        };
      },
    },
    reached: reached.promise,
    refreshed: refreshed.promise,
    inputs,
    get refreshes() {
      return refreshes;
    },
    get disposed() {
      return disposed;
    },
    get connections() {
      return connections;
    },
    get credentialReads() {
      return credentialReads;
    },
    waitForPeerClose() {
      return once(desktopPeer, "close", { signal: AbortSignal.timeout(2000) });
    },
    drop() {
      desktopPeer.destroy();
    },
  };
}

test(
  "100 loopback desktop cycles release each session before reconnect",
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const parent = new AbortController();
    for (let cycle = 1; cycle <= 100; cycle++) {
      const session = await connectDesktop({ ...f.options, signal: parent.signal });
      try {
        const image = await session.capture();
        assert.equal(image.revision, 1);
        const waiting = assert.rejects(session.waitForChange(image.revision));
        await Promise.all([
          f.waitForPeerClose(),
          session.disconnect(),
          session.disconnect(),
          waiting,
        ]);
        assert.equal(session.state, "closed");
        assert.throws(() => session.capture());
        assert.equal(getEventListeners(parent.signal, "abort").length, 0);
        assert.equal(f.connections, cycle);
        assert.equal(f.disposed, cycle);
      } finally {
        if (session.state !== "closed") await session.disconnect();
      }
    }
  },
);

for (const refresh of [true, false]) {
  test(
    `desktop waits for a complete real update, refresh support=${refresh}`,
    { timeout: 5000 },
    async (t) => {
      const f = await fixture(t, { refresh });
      const session = await connectDesktop({
        ...f.options,
        requestedWidth: 1920,
        requestedHeight: 1080,
      });
      t.after(() => session.disconnect());
      assert.equal(session.state, "ready");
      assert.equal(session.width, 4);
      assert.equal(session.height, 2);
      assert.equal(session.revision, 1);
      assert.equal(f.refreshes, Number(refresh));
      assert.equal(f.disposed, 1);
      const first = await session.capture();
      const cached = await session.capture();
      assert.deepEqual(first.png, cached.png);
      assert.equal(first.capturedAt, cached.capturedAt);
      await Promise.all([session.disconnect(), session.disconnect()]);
      assert.equal(session.state, "closed");
      assert.throws(() => session.capture());
      assert.equal(f.connections, 1);
    },
  );
}

for (const frame of ["early-logon", "late-logon"]) {
  test(`desktop requests another refresh on ${frame}`, async (t) => {
    const f = await fixture(t, { frame });
    const session = await connectDesktop(f.options);
    t.after(() => session.disconnect());
    assert.equal(f.refreshes, 2);
    assert.equal(session.revision, 1);
  });
}

test("a desktop that ignores refreshes during initialization still gets a first frame", async (t) => {
  const f = await fixture(t, { frame: "delayed-desktop" });
  const session = await connectDesktop(f.options);
  t.after(() => session.disconnect());
  assert.equal(session.revision, 1);
  assert.equal(f.refreshes, 3);
});

for (const frame of ["no-logon", "delayed-logon"]) {
  test(`first frame after two ignored refreshes: ${frame}`, async (t) => {
    const f = await fixture(t, { frame });
    const session = await connectDesktop({ ...f.options, timeoutMs: 3500 });
    t.after(() => session.disconnect());
    assert.equal(session.revision, 1);
    assert.equal(f.refreshes, 3);
  });
}

test("duplicate logon notifications do not multiply scheduled refreshes", async (t) => {
  const f = await fixture(t, { frame: "duplicate-logon" });
  await assert.rejects(connectDesktop({ ...f.options, timeoutMs: 1000 }), (error) => {
    assert.equal(error.stage, "first-frame");
    assert.equal(error.receivedTypes[38], 2);
    assert.equal(error.refreshCount, 3);
    assert.match(error.message, /refreshCount=3/);
    return true;
  });
  assert.equal(f.refreshes, 3);
});

for (const frame of ["none", "partial"]) {
  test(
    `desktop cannot return ${frame} initial pixels as a ready screen`,
    { timeout: 5000 },
    async (t) => {
      const f = await fixture(t, { frame });
      await assert.rejects(connectDesktop({ ...f.options, timeoutMs: 350 }), (error) => {
        assert.equal(error.stage, "first-frame");
        assert.equal(error.refreshRect, true);
        assert.equal(error.refreshRequested, true);
        assert.equal(error.desktop.revision, frame === "partial" ? 1 : 0);
        assert.equal(error.receivedTypes[40], 1);
        assert.deepEqual(error.graphicsTypes, frame === "partial" ? { 1: 1 } : {});
        return true;
      });
      assert.equal(f.disposed, 1);
      assert.equal(f.connections, 1);
    },
  );
}

test(
  "cancellation during activation joins release and removes parent subscription",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t, { finalize: false });
    const parent = new AbortController();
    const pending = connectDesktop({ ...f.options, signal: parent.signal });
    const failed = assert.rejects(pending, (error) => error.stage === "activation");
    await f.reached;
    parent.abort();
    await failed;
    assert.equal(getEventListeners(parent.signal, "abort").length, 0);
    assert.equal(f.disposed, 1);
  },
);

for (const reason of ["idle", "remote"]) {
  test(
    `${reason} close rejects waits and invalidates cached captures`,
    { timeout: 5000 },
    async (t) => {
      const f = await fixture(t);
      const session = await connectDesktop({
        ...f.options,
        idleMs: reason === "idle" ? 100 : 5000,
      });
      await session.capture();
      const waiting = assert.rejects(session.waitForChange(session.revision));
      const closed = new Promise((resolve) =>
        session.signal.addEventListener("abort", resolve, { once: true }),
      );
      if (reason === "remote") f.drop();
      await closed;
      await waiting;
      assert.equal(session.state, "closed");
      assert.throws(() => session.capture());
      assert.throws(() => session.recordActivity());
      await session.disconnect();
    },
  );
}

test("a queued key follows the entire Unicode input on the wire", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const session = await connectDesktop(f.options);
  try {
    const text = "#123456789 ABCDEFGHI JKLMNOPQR STUVWXYZ0 123456789 甲乙xyz6789 END";
    await Promise.all([session.type(text), session.key("ESC")]);
    await t.waitFor(() => assert.equal(f.inputs.length, 3));
    const [first, second, key] = f.inputs;
    assert.equal(key.readUInt16LE(8), 4);
    let actual = "";
    for (const data of [first, second]) {
      for (let i = 12; i < data.length; i += 24)
        actual += String.fromCharCode(data.readUInt16LE(i));
    }
    assert.equal(actual, text);
  } finally {
    await session.disconnect();
  }
});

test(
  "input admission is bounded and cancellation never retries queued input",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    const session = await connectDesktop(f.options);
    const jobs = Array.from({ length: 65 }, () => session.type("fixture"));
    const outcomes = Promise.allSettled(jobs);
    await session.disconnect();
    const results = await outcomes;
    assert.equal(results[64].status, "rejected");
    assert.equal(results[64].reason.code, "ERR_DESKTOP_BUSY");
    assert.equal(
      results.slice(0, 64).every((result) => result.status === "rejected"),
      true,
    );
    assert.equal(f.connections, 1);
    assert.equal(f.inputs.length, 0);
  },
);

test(
  "session selection closes promptly without input, retry or sensitive diagnostics",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t, { sessionSelection: true });
    const parent = new AbortController();
    await assert.rejects(connectDesktop({ ...f.options, signal: parent.signal }), (error) => {
      assert.equal(error.code, "ERR_RDP_SESSION_SELECTION_REQUIRED");
      assert.equal(error.cause.code, error.code);
      assert.notEqual(error.termination, "TimeoutError");
      assert.deepEqual(error.logonNotification, { infoType: 3, notificationType: 0xfffffffb });
      const diagnostics = JSON.stringify(error);
      for (const secret of ["fixture-user", "fixture-password", "305419896"])
        assert.equal(diagnostics.includes(secret), false);
      return true;
    });
    assert.equal(f.connections, 1);
    assert.equal(f.disposed, 1);
    assert.equal(f.refreshes, 0);
    assert.equal(f.inputs.length, 0);
    assert.equal(getEventListeners(parent.signal, "abort").length, 0);
  },
);

test("pre-cancelled and invalid desktop requests never acquire credentials", async () => {
  let reads = 0;
  const options = {
    host: "127.0.0.1",
    port: 1,
    getCredentials() {
      reads++;
    },
  };
  for (const changes of [
    { signal: AbortSignal.abort() },
    { timeoutMs: 0 },
    { idleMs: -1 },
    { requestedWidth: 0 },
  ]) {
    await assert.rejects(connectDesktop({ ...options, ...changes }));
  }
  assert.equal(reads, 0);
});
