/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, generateKeyPairSync } from "node:crypto";
import ssh from "ssh2";
import { rdp } from "../src/desktop/rdp.js";

test("SSH handshake uses the operation deadline without a competing driver timer", async (t) => {
  const connect = t.mock.method(ssh.Client.prototype, "connect", function () {
    this.emit("error", new Error("fixture stopped"));
  });
  await assert.rejects(
    rdp.connectedTrustChallenge({
      host: "localhost",
      sftpUsername: "test",
      sftpPassword: "fixture",
    }),
    /fixture stopped/,
  );
  assert.equal(connect.mock.calls[0].arguments[0].readyTimeout, 0);
});

test(
  "SFTP publishes only completed uploads and reports failed cleanup",
  { timeout: 28000 },
  async (t) => {
    const { privateKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
      privateKeyEncoding: { type: "sec1", format: "pem" },
    });
    const hostKey = ssh.utils.parseKey(privateKey);
    if (hostKey instanceof Error) throw hostKey;
    const files = new Map();
    let failure;
    let controller;
    let authAttempts = 0;
    const rejectedKeys = [];
    t.after(() => assert.deepEqual(rejectedKeys, Array(3).fill("KEY_EXCHANGE_FAILED")));
    const server = new ssh.Server({ hostKeys: [privateKey] }, (client) => {
      client.setNoDelay(true);
      client.on("error", (error) => rejectedKeys.push(error.message));
      client.on("authentication", () => {
        authAttempts++;
      });
      client.on("authentication", (auth) =>
        auth.method === "password" && auth.password === "fixture" ? auth.accept() : auth.reject(),
      );
      client.on("session", (accept) =>
        accept().on("sftp", (start, reject) => {
          if (failure === "subsystem") return reject();
          if (failure === "subsystem-stall") return controller.abort(new Error("desktop closed"));
          const s = start();
          let stats = 0;
          s.on("OPEN", (id, name, flags) => {
            if (flags & 2) {
              assert.match(name, /^\.noobot-.*\.part$/);
              assert.ok(flags & 32);
              files.set(name, Buffer.alloc(0));
            }
            s.handle(id, Buffer.from(name));
          });
          s.on("WRITE", (id, handle, offset, data) => {
            if (failure === "write") return s.status(id, 4);
            if (failure === "disconnect") return client.end();
            if (failure === "abort" || failure === "stall") return controller.abort();
            const previous = files.get(handle.toString());
            assert.equal(offset, previous.length);
            files.set(handle.toString(), Buffer.concat([previous, data]));
            s.status(id, 0);
          });
          s.on("CLOSE", (id) => {
            if (failure === "abort-download-close") controller.abort();
            if (failure !== "stall") s.status(id, failure === "close" ? 4 : 0);
          });
          s.on("RENAME", (id, from, to) => {
            if (files.has(to)) return s.status(id, 4);
            files.set(to, files.get(from));
            files.delete(from);
            s.status(id, 0);
          });
          s.on("REMOVE", (id, name) =>
            s.status(id, failure !== "remove" && files.delete(name) ? 0 : 4),
          );
          s.on("LSTAT", (id, name) =>
            s.attrs(id, { size: files.get(name).length, mode: 0o100600 }),
          );
          s.on("FSTAT", (id, handle) => {
            stats++;
            if (failure === "abort-download-stat" && stats > 1) return controller.abort();
            if (failure === "stat") return s.status(id, 4);
            const changed =
              failure === "changed-before" || (failure === "changed-after" && stats > 1);
            s.attrs(id, {
              size: files.get(handle.toString()).length + Number(changed),
              mode: failure === "not-file" ? 0o040700 : 0o100600,
            });
          });
          s.on("READ", (id, handle, offset, length) => {
            if (failure === "abort-download-read") return controller.abort();
            if (failure === "truncated") return s.status(id, 1);
            if (failure === "read") return s.status(id, 4);
            const data = files.get(handle.toString());
            if (offset >= data.length) return s.status(id, 1);
            s.data(id, data.subarray(offset, offset + length));
          });
        }),
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const params = {
      host: "127.0.0.1",
      sftpPort: server.address().port,
      sftpUsername: "test",
      sftpPassword: "fixture",
      sftpHostKeySha256: createHash("sha256").update(hostKey.getPublicSSH()).digest("base64"),
    };
    const name = "sample.bin";
    const data = Buffer.from([0, 255, 128, 13, 10]);
    let activity = 0;
    const handle = {
      state: "ready",
      signal: new AbortController().signal,
      recordActivity() {
        activity++;
      },
    };
    const transfer = (request, context) =>
      rdp.access({
        handle,
        trustVerified: true,
        connector: { parameters: params },
        request,
        context,
      });
    const upload = (contentBase64) =>
      transfer(
        { operation: "upload", input: { name, contentBase64 } },
        { abortSignal: controller?.signal },
      );
    await t.test("SSH discovery and changed keys stop before authentication", async () => {
      const unpinned = { ...params, sftpHostKeySha256: undefined };
      const challenge = await rdp.connectedTrustChallenge(unpinned);
      assert.equal(challenge.kind, "ssh");
      assert.equal(challenge.fingerprint, `SHA256:${params.sftpHostKeySha256.slice(0, 43)}`);
      assert.equal(rdp.confirmCertificate(params, challenge), null);
      assert.equal(rdp.confirmCertificate({ ...unpinned, sftpPort: 1 }, challenge), null);
      params.sftpHostKeySha256 = "A".repeat(43);
      await assert.rejects(rdp.connectedTrustChallenge(params), /host key mismatch/);
      assert.match((await upload("AA==")).error, /host key mismatch/);
      assert.equal(authAttempts, 0);
      assert.equal(files.size, 0);
      Object.assign(params, rdp.confirmCertificate(unpinned, challenge));
      assert.equal(await rdp.connectedTrustChallenge(params), undefined);
      assert.ok(authAttempts > 0);
    });
    await t.test("pinned checks validate authentication and the SFTP subsystem", async () => {
      await assert.rejects(
        rdp.connectedTrustChallenge({ ...params, sftpPassword: "wrong" }),
        /authentication/i,
      );
      failure = "subsystem";
      await assert.rejects(rdp.connectedTrustChallenge(params), /subsystem/i);
      failure = "subsystem-stall";
      controller = new AbortController();
      await assert.rejects(
        rdp.connectedTrustChallenge(params, { signal: controller.signal }),
        /desktop closed/,
      );
      controller = undefined;
      failure = null;
    });
    for (const stage of ["write", "close"]) {
      await t.test(`reject failed ${stage}`, async () => {
        files.clear();
        failure = stage;
        assert.equal((await upload("YQ==")).ok, false);
        assert.equal(files.size, 0);
      });
    }
    failure = null;
    const before = activity;
    assert.equal((await upload(data.toString("base64"))).ok, true);
    assert.equal(activity, before + 1);
    assert.equal((await upload("YQ==")).ok, false);
    assert.equal(files.size, 1);
    assert.deepEqual(files.get(name), data);
    const result = await transfer(
      { operation: "download", input: { name } },
      {
        artifactSink: ([file]) => {
          assert.deepEqual(Buffer.from(file.contentBase64, "base64"), data);
          return { attachments: [name] };
        },
      },
    );
    assert.equal(result.ok, true);
    assert.equal(activity, before + 3);
    failure = "remove";
    assert.match((await upload("YQ==")).error, /check temporary file .*\.part/);
    for (const stage of [
      "read",
      "truncated",
      "close",
      "stat",
      "changed-before",
      "changed-after",
      "not-file",
    ]) {
      await t.test(`download rejects ${stage} before publishing`, async () => {
        failure = stage;
        const response = await transfer(
          { operation: "download", input: { name } },
          {
            artifactSink: () => assert.fail("incomplete download published"),
          },
        );
        assert.equal(response.ok, false);
      });
    }
    for (const stage of ["read", "stat", "close"]) {
      await t.test(`download cancellation during ${stage} prevents publication`, async () => {
        failure = `abort-download-${stage}`;
        controller = new AbortController();
        const response = await transfer(
          { operation: "download", input: { name } },
          {
            abortSignal: controller.signal,
            artifactSink: () => assert.fail("cancelled download published"),
          },
        );
        assert.equal(response.ok, false);
        assert.equal(response.code, "connector_aborted");
      });
    }
    controller = undefined;
    failure = null;
    for (const size of [0, 1024 * 1024]) {
      await t.test(`round trip ${size} bytes`, async () => {
        files.clear();
        const payload = Buffer.alloc(size, 189).toString("base64");
        const response = await upload(payload);
        assert.equal(response.ok, true, response.error);
        assert.equal(files.get(name).toString("base64"), payload);
        const downloaded = await transfer(
          { operation: "download", input: { name } },
          {
            artifactSink: ([file]) => {
              assert.equal(file.contentBase64 === payload, true);
              return { attachments: [name] };
            },
          },
        );
        assert.equal(downloaded.ok, true, downloaded.error);
      });
    }
    const beforeInvalid = activity;
    assert.equal((await upload(Buffer.alloc(1024 * 1024 + 1).toString("base64"))).ok, false);
    assert.equal(activity, beforeInvalid);
    for (const stage of ["abort", "disconnect", "stall"]) {
      await t.test(`interrupted upload: ${stage}`, async () => {
        files.clear();
        failure = stage;
        controller = new AbortController();
        const response = await upload("YQ==");
        assert.equal(response.ok, false);
        assert.equal(files.has(name), false);
        if (stage !== "disconnect") assert.equal(response.code, "connector_aborted");
        if (stage === "abort") assert.equal(files.size, 0);
        else {
          assert.equal(files.size, 1);
          assert.ok(response.error.includes([...files.keys()][0]), response.error);
        }
      });
    }
  },
);
