/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import ssh from "ssh2";
import { vnc } from "../src/desktop/vnc.js";
import { hostKey } from "./ssh-host-key.js";

const parsed = ssh.utils.parseKey(hostKey);
if (parsed instanceof Error) throw parsed;
const digest = createHash("sha256").update(parsed.getPublicSSH()).digest("base64");

test("auto rejects incomplete SSH settings before connecting", async () => {
  const parameters = { host: "127.0.0.1", password: "test", sshUsername: "fixture" };
  await assert.rejects(vnc.create({ connector: { parameters } }), /SSH password is required/);
});

for (const transportMode of ["auto", "ssh-tunnel"]) {
  for (const scenario of ["capture", "first", "mismatch", "disconnect"]) {
    test(`VNC ${transportMode} over pinned SSH: ${scenario}`, { timeout: 6000 }, async (t) => {
      const closed = Promise.withResolvers();
      let passwords = 0;
      const server = new ssh.Server({ hostKeys: [hostKey] }, (peer) => {
        t.after(() => peer.end());
        peer.on("error", () => {});
        peer.on("close", closed.resolve);
        peer.on("authentication", (ctx) => {
          if (ctx.method === "password") passwords++;
          if (ctx.username === "fixture" && ctx.password === "test-only") ctx.accept();
          else ctx.reject(["password"]);
        });
        peer.on("tcpip", (accept, reject, info) => {
          assert.equal(info.destIP, "127.0.0.1");
          assert.equal(info.destPort, 5901);
          const channel = accept();
          channel.on("error", () => {});
          channel.resume();
          if (scenario === "disconnect") return channel.end();
          channel.write(
            Buffer.concat([
              Buffer.from("RFB 003.889\n\x02\x1e\x02"),
              Buffer.alloc(20),
              Buffer.from("00010001", "hex"),
              Buffer.alloc(20),
              Buffer.from("00000001000000000001000100000000ff000000", "hex"),
            ]),
          );
        });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => server.close());
      const parameters = {
        host: "127.0.0.1",
        port: 5901,
        password: "test",
        transportMode,
        sshUsername: "fixture",
        sshPassword: "test-only",
        sshPort: server.address().port,
        sshHostKeySha256: scenario === "mismatch" ? "A".repeat(43) : `SHA256:${digest}`,
      };
      if (scenario === "first") {
        delete parameters.sshHostKeySha256;
        const error = await vnc
          .create({ connector: { parameters }, context: { abortSignal: t.signal } })
          .catch((e) => e);
        const challenge = vnc.certificateChallenge(parameters, error);
        assert.equal(challenge?.kind, "ssh-tunnel", error.stack);
        assert.equal(challenge.fingerprint, `SHA256:${digest.replace(/=$/, "")}`);
        assert.equal(passwords, 0);
        assert.equal(vnc.confirmCertificate(parameters, { ...challenge, port: 0 }), null);
        Object.assign(parameters, vnc.confirmCertificate(parameters, challenge));
        assert.equal(parameters.sftpHostKeySha256, undefined);
        assert.equal(vnc.confirmCertificate(parameters, challenge), null);
      }
      const result = vnc.create({ connector: { parameters }, context: { abortSignal: t.signal } });
      if (scenario === "capture" || scenario === "first") {
        const session = await result;
        try {
          assert.equal((await session.capture()).width, 1);
        } finally {
          session.disconnect();
        }
      } else
        await assert.rejects(
          result,
          scenario === "mismatch" ? /mismatch/ : /disconnect|closed|premature/i,
        );
      await closed.promise;
      assert.equal(passwords, scenario === "mismatch" ? 0 : 1);
    });
  }
}
