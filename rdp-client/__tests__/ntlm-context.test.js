/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createNtlmContext } from "../src/security/ntlm-context.js";
import { CredsspClient } from "../src/security/credssp-client.js";
import { decodeTsRequest, encodeTsRequest } from "../src/protocol/credssp.js";

const enabled = Boolean(process.env.RDP_REFERENCE_PYTHONPATH);
const credentials = Object.freeze({
  domain: "DOMAIN",
  username: "fixture-user",
  password: "fixture-password",
});

async function reference(t, values = credentials) {
  const directory = await mkdtemp(join(tmpdir(), "rdp-reference-"));
  const credentialFile = join(directory, "credentials");
  await writeFile(credentialFile, `${values.domain}:${values.username}:${values.password}\n`, {
    mode: 0o600,
  });
  const child = spawn(
    "python3",
    [fileURLToPath(new URL("./fixtures/spnego-peer.py", import.meta.url))],
    {
      env: {
        ...process.env,
        PYTHONPATH: process.env.RDP_REFERENCE_PYTHONPATH,
        NTLM_USER_FILE: credentialFile,
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let stderr = "";
  child.stderr.on("data", (bytes) => {
    stderr = (stderr + bytes).slice(-4096);
  });
  const exit = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  t.after(async () => {
    child.stdin.end();
    child.kill();
    await exit;
    await rm(directory, { recursive: true });
  });
  return async (operation, bytes) => {
    child.stdin.write(JSON.stringify({ operation, data: bytes?.toString("base64") ?? "" }) + "\n");
    const { value, done } = await lines.next();
    assert.equal(done, false, `Independent reference exited: ${stderr}`);
    const result = JSON.parse(value);
    return {
      ...result,
      data: result.data === undefined ? undefined : Buffer.from(result.data, "base64"),
    };
  };
}

async function connected(t, values = credentials) {
  const peer = await reference(t, values);
  const client = await createNtlmContext({ serverName: "localhost", getCredentials: () => values });
  t.after(() => client.dispose());
  let step = await client.step();
  assert.equal(step.token[0], 0x60);
  assert.ok(step.token.includes(Buffer.from("NTLMSSP\0")));
  for (let count = 0; count < 32; count++) {
    const response = await peer("step", step.token);
    assert.equal(response.error, undefined);
    if (step.complete && response.complete) return { client, peer };
    step = await client.step(response.data);
    if (step.complete && response.complete && !step.token) return { client, peer };
  }
  assert.fail("Negotiation round budget exceeded");
}

test("NTLM provider rejects cancellation and invalid configuration before credentials", async () => {
  let fetched = 0;
  const getCredentials = () => {
    fetched++;
    return credentials;
  };
  await assert.rejects(
    createNtlmContext({ serverName: "localhost", getCredentials, signal: AbortSignal.abort() }),
    { name: "AbortError" },
  );
  for (const serverName of ["", "bad name", "bad@name", "bad\0name", null]) {
    await assert.rejects(createNtlmContext({ serverName, getCredentials }), /server identity/u);
  }
  assert.equal(fetched, 0);
});

test(
  "NTLM interoperates with independent pyspnego in both encryption directions",
  { skip: !enabled, timeout: 15000 },
  async (t) => {
    const { client, peer } = await connected(t);
    for (const plaintext of [
      Buffer.from("public-key binding"),
      Buffer.from("Unicode: 中文 🖥️"),
      Buffer.alloc(32768, 0xa7),
    ]) {
      const protectedBytes = await client.wrap(plaintext);
      assert.equal(protectedBytes.readUInt32LE(), 1);
      assert.equal(protectedBytes.includes(plaintext), false);
      const decrypted = await peer("unwrap", protectedBytes);
      assert.equal(decrypted.error, undefined);
      assert.equal(decrypted.encrypted, true);
      assert.deepEqual(decrypted.data, plaintext);
      const reverse = await peer("wrap", plaintext);
      assert.equal(reverse.encrypted, true);
      assert.deepEqual(await client.unwrap(reverse.data), plaintext);
    }
    await Promise.all([client.dispose(), client.dispose()]);
    await assert.rejects(client.wrap(Buffer.from("closed")), /closed/u);
  },
);

test(
  "passwords retain exact boundaries across repeated independent authentications",
  { skip: !enabled, timeout: 30000 },
  async (t) => {
    for (const password of ["a", "short-secret", "密码🖥️", "x".repeat(257)]) {
      for (let repetition = 0; repetition < 4; repetition++) {
        await t.test(
          `password byte length ${Buffer.byteLength(password)}, exchange ${repetition + 1}`,
          async (scenario) => {
            Buffer.allocUnsafe(8192).fill(0xff);
            const { client, peer } = await connected(scenario, { ...credentials, password });
            const plaintext = Buffer.from("independently verified credential boundary");
            const response = await peer("unwrap", await client.wrap(plaintext));
            assert.equal(response.error, undefined);
            assert.deepEqual(response.data, plaintext);
          },
        );
      }
    }
  },
);

test("NTLM provider rejects NUL credentials without truncation", async () => {
  await assert.rejects(
    createNtlmContext({
      serverName: "localhost",
      getCredentials: () => ({ ...credentials, password: "" }),
    }),
    /nonempty password/u,
  );
  for (const field of ["domain", "username", "password"]) {
    await assert.rejects(
      createNtlmContext({
        serverName: "localhost",
        getCredentials: () => ({ ...credentials, [field]: "before\0after" }),
      }),
      /cannot contain NUL/u,
    );
  }
});

test(
  "independent NTLM contexts authenticate concurrently",
  { skip: !enabled, timeout: 15000 },
  async (t) => {
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        const { client, peer } = await connected(t);
        const plaintext = Buffer.from("isolated-session");
        assert.deepEqual((await peer("unwrap", await client.wrap(plaintext))).data, plaintext);
      }),
    );
  },
);

test(
  "NTLM rejects independently corrupted protected messages",
  { skip: !enabled, timeout: 15000 },
  async (t) => {
    const { client, peer } = await connected(t);
    const protectedBytes = (await peer("wrap", Buffer.from("server-binding"))).data;
    protectedBytes[4] ^= 1;
    await assert.rejects(client.unwrap(protectedBytes), { code: "ERR_RDP_SECURITY_CONTEXT" });
  },
);

test("NTLM rejects protected-message replay", { skip: !enabled, timeout: 15000 }, async (t) => {
  const { client, peer } = await connected(t);
  const protectedBytes = (await peer("wrap", Buffer.from("one-use"))).data;
  assert.deepEqual(await client.unwrap(protectedBytes), Buffer.from("one-use"));
  await assert.rejects(client.unwrap(protectedBytes), { code: "ERR_RDP_SECURITY_CONTEXT" });
});

test("NTLM closes an in-flight step and disposes idempotently", { timeout: 15000 }, async () => {
  const context = await createNtlmContext({
    serverName: "localhost",
    getCredentials: () => credentials,
  });
  const starting = context.step();
  const closing = context.dispose();
  assert.equal(context.dispose(), closing);
  await assert.rejects(starting, /closed/u);
  await closing;
});

test(
  "CredSSP binds and delegates through the built-in provider and independent pyspnego",
  { skip: !enabled, timeout: 15000 },
  async (t) => {
    const peer = await reference(t);
    const context = await createNtlmContext({
      serverName: "localhost",
      getCredentials: () => credentials,
    });
    const key = Buffer.from("independent-authorized-TLS-public-key");
    let delegated = 0;
    const exchange = new CredsspClient({
      context,
      serverPublicKey: key,
      getCredentials: () => {
        delegated++;
        return credentials;
      },
    });
    t.after(() => exchange.close());
    let packet = await exchange.start();
    for (let count = 0; count < 32; count++) {
      const request = decodeTsRequest(packet);
      if (request.pubKeyAuth) {
        assert.equal(delegated, 0);
        if (request.negoTokens) {
          const final = await peer("step", request.negoTokens[0]);
          assert.equal(final.complete, true);
          assert.equal(final.error, undefined);
        }
        const actual = await peer("unwrap", request.pubKeyAuth);
        assert.equal(actual.error, undefined);
        const expected = createHash("sha256")
          .update("CredSSP Client-To-Server Binding Hash\0")
          .update(request.clientNonce)
          .update(key)
          .digest();
        assert.deepEqual(actual.data, expected);
        const serverBinding = createHash("sha256")
          .update("CredSSP Server-To-Client Binding Hash\0")
          .update(request.clientNonce)
          .update(key)
          .digest();
        const protectedBinding = await peer("wrap", serverBinding);
        const delegation = decodeTsRequest(
          await exchange.receive(
            encodeTsRequest({ version: 6, pubKeyAuth: protectedBinding.data }),
          ),
        );
        assert.equal(exchange.state, "credentials-ready");
        assert.equal(delegated, 1);
        const plaintext = await peer("unwrap", delegation.authInfo);
        assert.equal(plaintext.error, undefined);
        assert.equal(plaintext.encrypted, true);
        assert.ok(plaintext.data.includes(Buffer.from(credentials.username, "utf16le")));
        assert.ok(plaintext.data.includes(Buffer.from(credentials.password, "utf16le")));
        plaintext.data.fill(0);
        return;
      }
      const response = await peer("step", request.negoTokens[0]);
      assert.equal(response.error, undefined);
      packet = await exchange.receive(encodeTsRequest({ version: 6, negoTokens: [response.data] }));
    }
    assert.fail("CredSSP exchange did not delegate");
  },
);
