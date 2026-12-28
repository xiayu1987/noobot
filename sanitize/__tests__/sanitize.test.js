/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  matchesSensitiveFieldPattern,
  sanitizeSensitiveFields,
  sanitizePersonalInformation,
  sanitizeSecrets,
  sanitizeUrl,
  sanitizeToolResultText,
} from "../src/index.js";

test("sensitive field matching preserves separator and case normalization", () => {
  for (const field of ["API_KEY", "api-key", " api.key ", "ApiKey", "ssh / key", "myTOKEN"])
    assert.equal(matchesSensitiveFieldPattern(field), true, field);
  for (const field of ["", "---", "content", "用户名称", "maxDepth"])
    assert.equal(matchesSensitiveFieldPattern(field), false, field);
});

test("recursive field sanitization preserves depth, options and input isolation", () => {
  const input = [{ content: { token: "first", visible: 1 } }, { content: { token: "second" } }];
  assert.deepEqual(sanitizeSensitiveFields(input), [
    { content: { token: "[Redacted]", visible: 1 } },
    { content: { token: "[Redacted]" } },
  ]);
  assert.deepEqual(sanitizeSensitiveFields(input, 0, { maxDepth: 1, maxDepthValue: "cut" }), [
    { content: "cut" },
    { content: "cut" },
  ]);
  assert.deepEqual(sanitizeSensitiveFields(input[0], 0, { replacement: "hidden" }), {
    content: { token: "hidden", visible: 1 },
  });
  assert.equal(input[0].content.token, "first");
  input[0].content.token = "changed";
  assert.equal(sanitizeSensitiveFields(input)[0].content.token, "[Redacted]");
});

test("masks personal information while preserving length and punctuation", () => {
  const input = "mail jane.doe@example.com phone +86 13812345678";
  const output = sanitizePersonalInformation(input);
  assert.equal(output.length, input.length);
  assert.equal(output, "mail xxxx.xxx@xxxxxxx.xxx phone +xx xxxxxxxxxxx");
});

test("masks valid Chinese ID and Luhn-valid bank card only", () => {
  const input = "ID 11010519491231002X card 4111111111111111 invalid 4111111111111112";
  const output = sanitizePersonalInformation(input);
  assert.equal(output, "ID xxxxxxxxxxxxxxxxxx card xxxxxxxxxxxxxxxx invalid 4111111111111112");
});

test("masks international PII with validation and preserves formatting", () => {
  const input = [
    "phone +1 (415) 555-2671",
    "ssn 123-45-6789 invalid 000-12-3456",
    "iban GB82 WEST 1234 5698 7654 32",
    "ipv4 203.0.113.42 ipv6 2001:db8::1",
    "mac 00:1A:2B:3C:4D:5E",
    "passport number: X12345678",
  ].join("\n");
  const output = sanitizePersonalInformation(input);
  assert.equal(output.length, input.length);
  assert.equal(
    output,
    [
      "phone +x (xxx) xxx-xxxx",
      "ssn xxx-xx-xxxx invalid 000-12-3456",
      "iban xxxx xxxx xxxx xxxx xxxx xx",
      "ipv4 xxx.x.xxx.xx ipv6 xxxx:xxx::x",
      "mac xx:xx:xx:xx:xx:xx",
      "passport number: xxxxxxxxx",
    ].join("\n"),
  );
});

test("does not mask invalid international identifiers or file paths", () => {
  const input = "iban GB82 TEST 1234 ssn 666-12-3456 path=/home/admin/203.0.113/project";
  assert.equal(sanitizePersonalInformation(input), input);
});

test("bank card detection respects identifier boundaries while retaining formatted card detection", () => {
  const file = "runtime/ops_workdir/e2e-ba315038-aaf4-441b-8c8d-124714357637/case036.txt";
  const input = `${file} id_4111111111111111 card 4111-1111-1111-1111`;
  assert.equal(
    sanitizePersonalInformation(input),
    `${file} id_4111111111111111 card xxxx-xxxx-xxxx-xxxx`,
  );
  const result = JSON.parse(
    sanitizeToolResultText(JSON.stringify({ locator: { view: "workspace", path: file } })),
  );
  assert.deepEqual(result.locator, { view: "workspace", path: file });
});

test("a UUID in a read result is not a phone number, but phone and secret values are masked", () => {
  const id = "f0dcd678-6104-498e-9398-13800138000f";
  const path = { view: "workspace", path: `runtime/ops_workdir/e2e-${id}/case036.txt` };
  const result = JSON.parse(
    sanitizeToolResultText(JSON.stringify({ path, content: `tel13800138000 token=${id}` })),
  );
  assert.deepEqual(result, {
    path,
    content: "telxxxxxxxxxxx token=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  });
});

test("compact UUIDv4 survives tool sanitization without exposing phones or secrets", () => {
  const id = "5e13800138004eac8e726514f1c25feb";
  const animationId = `animation.${id}`;
  const content = `tel13800138004 token=${id}`;
  assert.deepEqual(JSON.parse(sanitizeToolResultText(JSON.stringify({ animationId, content }))), {
    animationId,
    content: `telxxxxxxxxxxx token=${"x".repeat(32)}`,
  });
  assert.equal(
    sanitizePersonalInformation("5e13800138004eac-8e72-6514f1c25feb"),
    "5exxxxxxxxxxxeac-8e72-6514f1c25feb",
  );
});

test("does not mask loopback, private network, or link-local IP addresses", () => {
  const input = [
    "loopback 127.0.0.1 127.255.255.254 ::1 0:0:0:0:0:0:0:1",
    "private 10.0.0.1 172.16.0.1 172.31.255.254 192.168.1.10",
    "link-local 169.254.10.20 fe80::1 fe9f::1234",
    "unique-local fc00::1 fd12:3456:789a::1",
  ].join("\n");
  assert.equal(sanitizePersonalInformation(input), input);
});

test("continues masking public IP addresses next to private network boundaries", () => {
  const input = [
    "ipv4 9.255.255.255 11.0.0.1 172.15.255.255 172.32.0.1 192.167.1.1",
    "ipv6 2001:db8::1 fbff::1 fe7f::1 fec0::1",
  ].join("\n");
  const output = sanitizePersonalInformation(input);
  assert.equal(output.length, input.length);
  assert.doesNotMatch(output, /9\.255|11\.0|172\.15|172\.32|192\.167|2001|fbff|fe7f|fec0/);
});

test("self-maintained secret rules replace credentials without changing content shape", () => {
  const input = "github=ghp_1234567890abcdefghijklmnopqrstuvwxyz";
  const output = sanitizeSecrets(input);
  assert.equal(output.length, input.length);
  assert.equal(output, "github=xxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
});

test("secret assignments stop at sentence punctuation", () => {
  const input = "token=88b8c151167f53b346ae705c37dc3ad0，SHA-256=ebaddf93，完成。";
  const output = sanitizeSecrets(input);
  assert.equal(output, "token=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx，SHA-256=ebaddf93，完成。");
  assert.equal(
    sanitizeSecrets('token="highEntropy,Value_1234567890"'),
    'token="xxxxxxxxxxx,xxxxx_xxxxxxxxxx"',
  );
});

test("masks structured and contextual secrets but leaves paths and ordinary hashes unchanged", () => {
  const input = [
    "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345",
    "aws=AKIA1234567890ABCDEF",
    "jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456",
    'client_secret="highEntropy-Value_1234567890"',
    "hash=0123456789abcdef0123456789abcdef",
    "path=/home/admin/private/project",
  ].join("\n");
  const output = sanitizeSecrets(input);
  assert.equal(output.length, input.length);
  assert.match(output, /Authorization: Bearer x+/);
  assert.doesNotMatch(output, /AKIA|eyJhbGci|highEntropy/);
  assert.match(output, /hash=0123456789abcdef0123456789abcdef/);
  assert.match(output, /path=\/home\/admin\/private\/project/);
});

test("does not interpret digit runs inside protocol hashes as bank cards", async () => {
  const contentHash = "sha256:392683007315ab09b24c88f3635a306244e2f69ba8fa882103543b12a3165b34";
  const output = await sanitizeToolResultText(JSON.stringify({ contentHash }));
  assert.equal(JSON.parse(output).contentHash, contentHash);
});

test("preserves nested protocol hashes while sanitizing adjacent structured values", async () => {
  const contentHash = "sha256:d5c15623271639f818df4053c0d8818311e18e238821e4f7f03ac410c614d5e8";
  const output = await sanitizeToolResultText(
    JSON.stringify({
      summary: { contentHash, abstract: "mail jane@example.com" },
      messages: ["phone +86 13812345678"],
    }),
  );
  const parsed = JSON.parse(output);
  assert.equal(parsed.summary.contentHash, contentHash);
  assert.equal(parsed.summary.abstract, "mail xxxx@xxxxxxx.xxx");
  assert.equal(parsed.messages[0], "phone +xx xxxxxxxxxxx");
});

test("masks short bearer tokens without changing content shape", () => {
  const input = "authorization=Bearer test.jwt.token";
  const output = sanitizeSecrets(input);
  assert.equal(output.length, input.length);
  assert.equal(output, "authorization=Bearer xxxx.xxx.xxxxx");
});

test("tool result combines field, secret and PII sanitization", async () => {
  const output = await sanitizeToolResultText(
    JSON.stringify({
      password: "do-not-return",
      message: "mail jane@example.com token ghp_1234567890abcdefghijklmnopqrstuvwxyz",
    }),
  );
  const parsed = JSON.parse(output);
  assert.equal(parsed.password, "[Redacted]");
  assert.doesNotMatch(parsed.message, /jane|example|ghp_/);
  assert.equal(
    parsed.message.length,
    "mail jane@example.com token ghp_1234567890abcdefghijklmnopqrstuvwxyz".length,
  );
});

test("redacts WebSocket credentials while preserving protocol and routing", () => {
  for (const scheme of ["ws", "wss", "http", "https"]) {
    const output = sanitizeUrl(
      `${scheme}://localhost/socket?apikey=test-secret&sessionId=session-1`,
    );
    const parsed = new URL(output);
    assert.equal(parsed.protocol, `${scheme}:`);
    assert.equal(parsed.host, "localhost");
    assert.equal(parsed.pathname, "/socket");
    assert.equal(parsed.searchParams.get("apikey"), "[REDACTED]");
    assert.equal(parsed.searchParams.get("sessionId"), "session-1");
    assert.ok(!output.includes("test-secret"));
  }
});
