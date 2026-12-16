/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSecureContext, TLSSocket } from "node:tls";
import { connectDesktop } from "../src/client.js";
import { connectRdpTransport, isTrustedRdpTransport } from "../src/transport/connect.js";
import { extractCertificatePublicKey } from "../src/security/credssp-binding.js";

test("desktop distinguishes invalid TLS settings without disclosing values", async () => {
  for (const [settings, code] of [
    [{ serverName: "bad name" }, "ERR_RDP_SERVER_NAME"],
    [{ certificateFingerprint256: "bad pin" }, "ERR_RDP_FINGERPRINT_FORMAT"],
  ]) {
    await assert.rejects(
      connectDesktop({ host: "127.0.0.1", ...settings, getCredentials: assert.fail }),
      { message: `RDP desktop connection failed (transport: ${code})` },
    );
  }
});

test("desktop distinguishes an early X.224 disconnect", async (t) => {
  const server = createServer((socket) => socket.once("data", () => socket.end()));
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  await assert.rejects(
    connectDesktop({ host: "127.0.0.1", port: server.address().port, getCredentials: assert.fail }),
    { message: "RDP desktop connection failed (transport: x224-failed)" },
  );
});

function createFixture() {
  const directory = mkdtempSync(join(tmpdir(), "rdp-test-tls-"));
  try {
    const keyPath = join(directory, "key.pem");
    const certPath = join(directory, "cert.pem");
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
        "/CN=loopback",
        "-addext",
        "subjectAltName=IP:127.0.0.1,DNS:loopback",
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
  } finally {
    rmSync(directory, { recursive: true });
  }
}

function assertPeerReset(error) {
  assert.equal(error.code, "ECONNRESET");
}

test("RDP transport verifies certificate trust and endpoint identity", async (t) => {
  const { key, cert } = createFixture();
  const fingerprint = new X509Certificate(cert).fingerprint256;
  const replacement = new X509Certificate(createFixture().cert).fingerprint256;
  const secureContext = createSecureContext({ key, cert });
  const confirmation = Buffer.from("030000130ed000000000000200080002000000", "hex");
  const cases = [
    ["accepts trusted identity", "127.0.0.1", cert],
    ["rejects untrusted certificate", "127.0.0.1", undefined, "DEPTH_ZERO_SELF_SIGNED_CERT"],
    ["rejects wrong identity", "127.0.0.2", cert, "ERR_TLS_CERT_ALTNAME_INVALID"],
    ["accepts explicit DNS identity over IP", "127.0.0.2", cert, undefined, "loopback"],
    [
      "rejects incorrect explicit DNS identity",
      "127.0.0.1",
      cert,
      "ERR_TLS_CERT_ALTNAME_INVALID",
      "wrong.example",
    ],
    [
      "explicit identity still requires trust",
      "127.0.0.1",
      undefined,
      "DEPTH_ZERO_SELF_SIGNED_CERT",
      "loopback",
    ],
  ];
  cases.push(
    [
      "accepts pinned DNS identity over IP",
      "127.0.0.1",
      undefined,
      undefined,
      "loopback",
      fingerprint,
    ],
    [
      "accepts lowercase pin",
      "127.0.0.1",
      undefined,
      undefined,
      "loopback",
      fingerprint.replaceAll(":", "").toLowerCase(),
    ],
    [
      "rejects wrong pin",
      "127.0.0.1",
      undefined,
      "ERR_RDP_CERTIFICATE_PIN",
      "loopback",
      "00".repeat(32),
    ],
    [
      "rejects replaced certificate",
      "127.0.0.1",
      undefined,
      "ERR_RDP_CERTIFICATE_PIN",
      "loopback",
      replacement,
    ],
    [
      "pin still requires matching identity",
      "127.0.0.1",
      undefined,
      "ERR_TLS_CERT_ALTNAME_INVALID",
      "wrong.example",
      fingerprint,
    ],
    [
      "rejects expired pin",
      "127.0.0.1",
      undefined,
      "ERR_RDP_CERTIFICATE_VALIDITY",
      "loopback",
      fingerprint,
      Date.now() + 3 * 86400000,
    ],
    [
      "rejects future pin",
      "127.0.0.1",
      undefined,
      "ERR_RDP_CERTIFICATE_VALIDITY",
      "loopback",
      fingerprint,
      Date.now() - 3 * 86400000,
    ],
  );
  for (const [name, host, ca, code, serverName, certificateFingerprint256, now] of cases) {
    await t.test(name, { timeout: 5000 }, async (scenario) => {
      if (now) scenario.mock.method(Date, "now", () => now);
      let peer;
      const server = createServer((raw) => {
        peer = raw;
        raw.once("data", () => {
          raw.write(confirmation);
          peer = new TLSSocket(raw, { isServer: true, secureContext });
          peer.on("error", assertPeerReset);
        });
      });
      server.listen(0, host);
      scenario.after(() => {
        peer?.destroy();
        return new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      });
      await once(server, "listening");
      const options = {
        host,
        port: server.address().port,
        ca,
        serverName,
        certificateFingerprint256,
        timeoutMs: 2000,
      };
      const connecting = connectRdpTransport(options);
      if (code?.startsWith("ERR_RDP_CERTIFICATE_")) {
        await assert.rejects(connecting, { code });
        await assert.rejects(connectDesktop({ ...options, getCredentials: assert.fail }), {
          code: "ERR_RDP_DESKTOP",
          stage: "transport",
          message: `RDP desktop connection failed (transport: ${code})`,
        });
        return;
      }
      if (code) await assert.rejects(connecting, { code });
      else {
        const connection = await connecting;
        try {
          assert.equal(isTrustedRdpTransport(connection), true);
          const publicKey = extractCertificatePublicKey(connection.getPeerCertificate().raw);
          const expected = execFileSync(
            "openssl",
            ["rsa", "-pubout", "-RSAPublicKey_out", "-outform", "DER"],
            {
              input: key,
              stdio: ["pipe", "pipe", "pipe"],
            },
          );
          assert.deepEqual(publicKey, expected);
        } finally {
          connection.destroy();
        }
      }
    });
  }
});

test("invalid server identity rejects before opening a transport", async () => {
  for (const serverName of ["", "bad name", "bad\0name", null, 42]) {
    await assert.rejects(
      connectRdpTransport({
        host: "127.0.0.1",
        port: 3389,
        timeoutMs: 1000,
        serverName,
      }),
      /Invalid RDP server identity/u,
    );
  }
});

test("certificate key extraction rejects invalid certificate input", () => {
  assert.throws(() => extractCertificatePublicKey(Buffer.from("not a certificate")));
});
