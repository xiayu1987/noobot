/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash, randomUUID } from "node:crypto";
import { fileLimits } from "./file-limits.js";
import {
  CONNECTOR_ARTIFACT_KIND,
  CONNECTOR_FAILURE_CODE,
  CONNECTOR_TRUST_KIND,
} from "@noobot/connector-protocol";
import { loadDriverModule, commandOutput, connectorFailure } from "../channel-result.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { isFunction, text } from "@noobot/shared/value";

const NAME = /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u;
const SSH_READY_TIMEOUT_DISABLED = 0;

function invalid(message) {
  return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, message);
}

function remoteName(value) {
  const { maxNameChars } = fileLimits();
  if (
    typeof value !== "string" ||
    value.length > maxNameChars * 2 ||
    !NAME.test(value) ||
    [...value].length > maxNameChars ||
    /[. ]$/u.test(value) ||
    /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(value)
  ) {
    throw new TypeError("name must be a single regular file name");
  }
  return value;
}

function fingerprint(value) {
  const normalized = text(value).replace(/^SHA256:/iu, "");
  if (!/^[a-z0-9+/]{43}=?$/iu.test(normalized))
    throw new TypeError("Invalid SSH host key fingerprint (SHA-256)");
  return normalized.replace(/=$/u, "");
}

function endpoint({ host, sftpPort }) {
  return { host, port: sftpPort };
}

function keyDigest(key) {
  return createHash("sha256").update(key).digest("base64").replace(/=$/u, "");
}

export function confirmSftpKey(parameters, challenge) {
  const { host, port } = endpoint(parameters);
  if (parameters.sftpHostKeySha256 || host !== challenge.host || port !== challenge.port)
    return null;
  return { ...parameters, sftpHostKeySha256: challenge.fingerprint };
}

export async function checkSftpTrust(parameters, { signal: parentSignal } = {}) {
  const { sftpUsername, sftpPassword, sftpHostKeySha256 } = parameters;
  if (!sftpUsername && !sftpPassword) return;
  if (!sftpUsername || !sftpPassword)
    throw new Error("SFTP username and password must be provided together");
  const expected = sftpHostKeySha256 ? fingerprint(sftpHostKeySha256) : null;
  const loaded = await loadDriverModule("ssh2");
  if (!loaded.ok) throw new Error(loaded.failure.error);
  const client = new loaded.driver.Client();
  try {
    const signal = AbortSignal.any(
      [parentSignal, AbortSignal.timeout(TIME_THRESHOLDS.desktop.sftpTrustTimeoutMs)].filter(
        Boolean,
      ),
    );
    const digest = await connectSftp(parameters, client, { expected, signal });
    if (expected) return;
    return {
      kind: CONNECTOR_TRUST_KIND.SSH,
      ...endpoint(parameters),
      fingerprint: `SHA256:${digest}`,
      expires: new Date(Date.now() + TIME_THRESHOLDS.desktop.sftpHostKeyValidityMs).toISOString(),
    };
  } finally {
    client.destroy();
  }
}

export async function openDesktopTunnel(params, parentSignal) {
  const { host, port = 5900, sshPort, sshUsername, sshPassword, sshHostKeySha256 } = params;
  if (!sshUsername) throw Error("SSH username is required");
  if (!sshPassword) throw Error("SSH password is required");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw RangeError("Invalid VNC port");
  if (!sshHostKeySha256) {
    const challenge = await checkSftpTrust(
      { host, sftpPort: sshPort, sftpUsername: sshUsername, sftpPassword: sshPassword },
      { signal: parentSignal },
    );
    throw Object.assign(new Error("SSH tunnel host key confirmation required"), {
      challenge: { ...challenge, kind: CONNECTOR_TRUST_KIND.SSH_TUNNEL },
    });
  }
  const expected = fingerprint(sshHostKeySha256);
  const loaded = await loadDriverModule("ssh2");
  if (!loaded.ok) throw Error(loaded.failure.error);
  const client = new loaded.driver.Client();
  const signal = AbortSignal.any(
    [parentSignal, AbortSignal.timeout(TIME_THRESHOLDS.desktop.sftpTrustTimeoutMs)].filter(Boolean),
  );
  try {
    const stream = await connectSftp(
      { host, sftpPort: sshPort, sftpUsername: sshUsername, sftpPassword: sshPassword },
      client,
      { expected, signal, desktopPort: port },
    );
    stream.once("close", () => client.destroy());
    client.once("close", () => stream.destroy());
    return stream;
  } catch (error) {
    client.destroy();
    throw error;
  }
}

function connectSftp(parameters, client, { expected, signal, desktopPort }) {
  const inspectOnly = expected === null;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", cancel);
      if (error) reject(error);
      else resolve(value);
    };
    const cancel = () => {
      finish(signal.reason);
      client.destroy();
    };
    signal.addEventListener("abort", cancel, { once: true });
    client.on("error", (error) => finish(error));
    client.once("close", () => finish(new Error("SFTP disconnected")));
    if (!inspectOnly)
      client.once("ready", () => {
        if (desktopPort) client.forwardOut("127.0.0.1", 0, "127.0.0.1", desktopPort, finish);
        else client.sftp(finish);
      });
    client.connect({
      ...endpoint(parameters),
      username: parameters.sftpUsername,
      ...(!inspectOnly && { password: parameters.sftpPassword }),
      readyTimeout: SSH_READY_TIMEOUT_DISABLED,
      hostVerifier(key) {
        const digest = keyDigest(key);
        if (expected === digest) return true;
        if (inspectOnly) finish(null, digest);
        else finish(new Error("SSH host key mismatch; verify the server identity"));
        return false;
      },
    });
  });
}

function remoteOperations(sftp, signal, cleanupSignal) {
  const disconnected = new AbortController();
  const stop = AbortSignal.any([signal, disconnected.signal]);
  const cleanupStop = AbortSignal.any([cleanupSignal, disconnected.signal]);
  sftp.once("close", () => disconnected.abort(new Error("SFTP disconnected")));
  sftp.on("error", (error) => disconnected.abort(error));
  return (method, ...args) =>
    new Promise((resolve, reject) => {
      const lifetime = method === "close" || method === "unlink" ? cleanupStop : stop;
      lifetime.throwIfAborted();
      const cancel = () => reject(lifetime.reason);
      lifetime.addEventListener("abort", cancel, { once: true });
      const done = (error, value) => {
        lifetime.removeEventListener("abort", cancel);
        if (error) reject(error);
        else resolve(value);
      };
      try {
        sftp[method](...args, done);
      } catch (error) {
        done(error);
      }
    });
}

async function withHandle(remote, handle, perform) {
  let failure;
  try {
    return await perform();
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await closeHandle(remote, handle, failure);
  }
}
async function closeHandle(remote, handle, failure) {
  try {
    await remote("close", handle);
  } catch (error) {
    if (!failure) throw error;
    throw new AggregateError(
      [failure, error],
      `${failure.message}; close failed: ${error.message}`,
    );
  }
}

async function download(remote, name, size) {
  const handle = await remote("open", name, "r");
  return withHandle(remote, handle, async () => {
    const stat = await remote("fstat", handle);
    if (!stat.isFile() || stat.size !== size)
      throw new Error("Remote file changed before download");

    const buffer = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = await remote("read", handle, buffer, offset, buffer.length - offset, offset);
      if (!count) break;
      offset += count;
    }
    const finalStat = await remote("fstat", handle);
    if (offset !== size || finalStat.size !== size)
      throw new Error("Remote file size changed during download");
    return buffer.subarray(0, size);
  });
}

async function upload(remote, name, content) {
  const temporary = `.noobot-${randomUUID()}.part`;
  let stage = "open";
  try {
    const handle = await remote("open", temporary, "wx", 0o600);
    stage = "write";
    await withHandle(remote, handle, async () => {
      if (!content.length) return;
      const written = await remote("write", handle, content, 0, content.length, 0);
      if (written !== content.length) throw new Error("Incomplete SFTP write");
    });

    stage = "rename";
    await remote("rename", temporary, name);
  } catch (error) {
    if (stage === "open") {
      throw new AggregateError([error], `${error.message}; check temporary file ${temporary}`);
    }
    try {
      await remote("unlink", temporary);
    } catch (cleanupError) {
      const target = stage === "rename" ? ` and destination ${name}` : "";
      throw new AggregateError(
        [error, cleanupError],
        `${error.message}; cleanup failed: ${cleanupError.message}; check temporary file ${temporary}${target}`,
      );
    }
    throw error;
  }
}

export function missingTransferSettings(parameters) {
  return ["sftpUsername", "sftpPassword", "sftpHostKeySha256"].filter(
    (field) => !parameters?.[field],
  );
}

function prepareTransfer(parameters, request, context) {
  const { operation, input = {} } = request;
  const { maxBytes, maxBase64Length } = fileLimits();
  if (operation !== "upload" && operation !== "download")
    return invalid("Unsupported transfer operation");
  if (operation === "download" && !isFunction(context.artifactSink)) {
    return connectorFailure(
      CONNECTOR_FAILURE_CODE.CONFIG_INVALID,
      "Session attachment sink required",
    );
  }
  let expected;
  try {
    expected = fingerprint(parameters.sftpHostKeySha256);
  } catch (error) {
    return connectorFailure(CONNECTOR_FAILURE_CODE.CONFIG_INVALID, error.message);
  }
  if (
    Object.keys(input).some(
      (key) => key !== "name" && !(operation === "upload" && key === "contentBase64"),
    )
  )
    return invalid("Unexpected file field");
  let name;
  let content;
  try {
    name = remoteName(input.name);
  } catch (error) {
    return invalid(error.message);
  }
  if (operation === "upload") {
    if (typeof input.contentBase64 !== "string" || input.contentBase64.length > maxBase64Length)
      return invalid("Invalid upload size or type");
    content = Buffer.from(input.contentBase64, "base64");
    if (content.length > maxBytes) return invalid(`file exceeds ${maxBytes} bytes`);
    if (content.toString("base64") !== input.contentBase64)
      return invalid("contentBase64 is invalid");
  }
  return { operation, expected, name, content, maxBytes };
}

export async function transferFile({
  parameters,
  request,
  context,
  handle: { signal: desktopSignal, recordActivity },
  protocol,
}) {
  const prepared = prepareTransfer(parameters, request, context);
  if (prepared.ok === false) return prepared;
  const { operation, expected, name, maxBytes } = prepared;
  let { content } = prepared;
  const loaded = await loadDriverModule("ssh2");
  if (!loaded.ok) return loaded.failure;
  const client = new loaded.driver.Client();
  const signal = AbortSignal.any(
    [
      desktopSignal,
      context.abortSignal,
      AbortSignal.timeout(TIME_THRESHOLDS.desktop.sftpTransferTimeoutMs),
    ].filter(Boolean),
  );
  const cleanup = new AbortController();
  let cleanupTimer;
  try {
    signal.throwIfAborted();
    recordActivity();
    const sftp = await connectSftp(parameters, client, { expected, signal });
    signal.throwIfAborted();
    signal.addEventListener("abort", limitCleanup, { once: true });
    const remote = remoteOperations(sftp, signal, cleanup.signal);
    if (operation === "upload") {
      await upload(remote, name, content);
      return commandOutput({ name, bytes: content.length });
    }
    const stat = await remote("lstat", name);
    if (
      !stat.isFile() ||
      !Number.isSafeInteger(stat.size) ||
      stat.size < 0 ||
      stat.size > maxBytes
    ) {
      return invalid(`Regular file up to ${maxBytes} bytes required`);
    }
    content = await download(remote, name, stat.size);
    signal.throwIfAborted();
  } catch (error) {
    if (signal.aborted)
      return connectorFailure(
        CONNECTOR_FAILURE_CODE.ABORTED,
        error instanceof AggregateError
          ? `SFTP transfer aborted: ${error.message}`
          : "SFTP transfer aborted",
      );
    return connectorFailure(
      CONNECTOR_FAILURE_CODE.EXECUTION_FAILED,
      `SFTP ${operation} failed: ${error.message}`,
    );
  } finally {
    signal.removeEventListener("abort", limitCleanup);
    clearTimeout(cleanupTimer);
    if (signal.aborted) disconnect();
    else client.end();
  }
  function disconnect() {
    client.destroy();
  }
  function limitCleanup() {
    cleanupTimer = setTimeout(
      () => cleanup.abort(new Error("SFTP cleanup timed out")),
      TIME_THRESHOLDS.desktop.sftpCleanupTimeoutMs,
    );
  }
  const result = await context.artifactSink(
    [
      {
        name,
        mimeType: "application/octet-stream",
        contentBase64: content.toString("base64"),
      },
    ],
    { kind: CONNECTOR_ARTIFACT_KIND.SESSION_FILE, generationSource: `${protocol}_sftp_download` },
  );
  if (!result.attachments.length)
    return connectorFailure(CONNECTOR_FAILURE_CODE.EXECUTION_FAILED, "File was not saved");
  return commandOutput({ name, bytes: content.length, attachments: result.attachments });
}
