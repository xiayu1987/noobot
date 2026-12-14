/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { rdp } from "../src/desktop/rdp.js";

test("RDP binds confirmed identities to the endpoint and never replaces an existing pin", () => {
  const certificate = {
    kind: "tls",
    host: "host",
    port: 3389,
    serverName: "desktop",
    fingerprint: "AB".repeat(32),
    expires: new Date(Date.now() + 60000).toISOString(),
  };
  const parameters = { host: "host" };
  assert.equal(
    rdp.confirmCertificate(parameters, certificate).certificateFingerprint256,
    certificate.fingerprint,
  );
  for (const change of [
    { host: "other" },
    { port: 3390 },
    { serverName: "other" },
    { certificateFingerprint256: "pin" },
  ]) {
    assert.equal(rdp.confirmCertificate({ ...parameters, ...change }, certificate), null);
  }
});

test("RDP certificate challenge recognizes only unpinned self-signed transport failures", async () => {
  const cause = Object.assign(new Error(), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" });
  const failure = { code: "ERR_RDP_DESKTOP", stage: "transport", cause };
  const params = { host: "127.0.0.1", port: -1 };

  await assert.rejects(rdp.certificateChallenge(params, failure), {
    name: "TypeError",
    message: "Invalid RDP endpoint",
  });
  assert.equal(
    await rdp.certificateChallenge({ ...params, certificateFingerprint256: "pinned" }, failure),
    null,
  );
  assert.equal(
    await rdp.certificateChallenge(params, { ...failure, stage: "authentication" }),
    null,
  );
  assert.equal(
    await rdp.certificateChallenge(params, { ...failure, cause: { code: "CERT_HAS_EXPIRED" } }),
    null,
  );
});
