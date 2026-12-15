/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPublicKey, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { extractCertificatePublicKey } from "../src/security/credssp-binding.js";

for (const algorithm of ["rsa", "ec"]) {
  test(`certificate binding extracts ${algorithm} public key bytes from v1 PEM and DER`, () => {
    const directory = mkdtempSync(join(tmpdir(), "rdp-binding-"));
    try {
      const certPath = join(directory, "cert.pem");
      const keyPath = join(directory, "key.pem");
      const configPath = join(directory, "openssl.cnf");
      writeFileSync(configPath, "[req]\ndistinguished_name = subject\n[subject]\n");
      const keyOptions =
        algorithm === "rsa"
          ? ["-newkey", "rsa:2048"]
          : ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256"];
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-nodes",
          ...keyOptions,
          "-days",
          "1",
          "-config",
          configPath,
          "-subj",
          "/CN=binding-test",
          "-keyout",
          keyPath,
          "-out",
          certPath,
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      const pem = readFileSync(certPath);
      const certificate = new X509Certificate(pem);
      const key = createPublicKey(readFileSync(keyPath));
      let expected;
      if (algorithm === "rsa") expected = key.export({ type: "pkcs1", format: "der" });
      else {
        const { x, y } = key.export({ format: "jwk" });
        expected = Buffer.concat([
          Buffer.from([4]),
          Buffer.from(x, "base64url"),
          Buffer.from(y, "base64url"),
        ]);
      }
      const extracted = extractCertificatePublicKey(pem);
      assert.deepEqual(extracted, expected);
      assert.deepEqual(extractCertificatePublicKey(certificate.raw), expected);
      extracted.fill(0);
      assert.deepEqual(extractCertificatePublicKey(pem), expected);
      assert.throws(() => extractCertificatePublicKey(key.export({ type: "spki", format: "der" })));
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
}
