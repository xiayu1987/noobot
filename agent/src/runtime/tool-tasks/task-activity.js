/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { StringDecoder } from "node:string_decoder";
import { sanitizeSecrets, sanitizeSensitiveFields } from "@noobot/sanitize";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { saveActivities } from "./task-repository.js";

export function redactText(value) {
  return sanitizeSecrets(
    String(value ?? "")
      .replace(
        /(\b(?:[\w-]*[_-])?(?:password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie|auth|private[_-]?key)\b["']?\s*(?:[=:]\s*|\s+)(?:(?:bearer|basic)\s+)?)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
        "$1[redacted]",
      )
      .replace(/(\b(?:bearer|basic)\s+)\S+/gi, "$1[redacted]")
      .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@"),
  );
}
export function redactData(data) {
  return sanitizeSensitiveFields(data, 0, {
    sanitizeText: redactText,
    maxDepthValue: "[redacted]",
  });
}

function readProgressLines(stream, text, onProgress) {
  const parts = ((stream.pending ?? "") + text).split("\n");
  stream.pending = parts.pop().slice(0, 1025);
  for (const line of parts) {
    if (!line.startsWith("NOOBOT_PROGRESS ") || line.length > 1024) continue;
    onProgress(parseProgress(line.slice(16)));
  }
}

function parseProgress(payload) {
  try {
    return JSON.parse(payload);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function createTaskActivity() {
  const streams = new Map();
  const activity = {};
  let notify;
  let changed = false;
  function markChanged() {
    changed = true;
    notify?.();
  }
  function observe(listener) {
    notify = listener;
    if (changed) notify?.();
  }
  function onOutput(name, chunk) {
    if (!streams.has(name)) streams.set(name, { decoder: new StringDecoder("utf8"), text: "" });
    const stream = streams.get(name);
    const text = stream.decoder.write(Buffer.from(chunk));
    if (!text) return;
    if (name === "stdout") readProgressLines(stream, text, onProgress);
    stream.text += text;
    if (stream.truncated) {
      const end = stream.text.indexOf("\n");
      if (end < 0) {
        stream.text = "";
        return;
      }
      stream.text = stream.text.slice(end + 1);
      stream.truncated = false;
    }
    if (stream.text.length > 32768) {
      const cut = stream.text.indexOf("\n", stream.text.length - 16384);
      stream.truncated = cut < 0;
      stream.text = cut < 0 ? "[truncated]" : stream.text.slice(cut + 1);
    }
    activity.lastOutputAt = Date.now();
    activity.channel = name;
    markChanged();
  }
  function onProgress(progress) {
    if (
      !Number.isSafeInteger(progress?.total) ||
      progress.total <= 0 ||
      !Number.isSafeInteger(progress.completed) ||
      progress.completed < 0 ||
      progress.completed > progress.total
    )
      return;
    const next = {
      completed: progress.completed,
      total: progress.total,
      label: redactText(progress.label).slice(0, 160),
    };
    for (const field of ["passed", "failed"])
      if (
        Number.isSafeInteger(progress[field]) &&
        progress[field] >= 0 &&
        progress[field] <= progress.completed
      )
        next[field] = progress[field];
    const prior = activity.progress;
    if (
      prior &&
      prior.completed === next.completed &&
      prior.total === next.total &&
      prior.label === next.label &&
      prior.passed === next.passed &&
      prior.failed === next.failed
    )
      return;
    activity.progress = next;
    activity.progressAt = Date.now();
    markChanged();
  }
  function snapshot() {
    changed = false;
    const output = Object.fromEntries(
      [...streams].map(([name, stream]) => [name, redactText(stream.text).slice(-16384)]),
    );
    return {
      ...activity,
      output,
      latestOutput: output[activity.channel]?.trimEnd().split("\n").at(-1)?.slice(-200),
    };
  }
  return { onOutput, onProgress, snapshot, observe };
}

const batches = new Map();

function schedule(batch) {
  if (batch.flushing || batch.timer || !batch.dirty.size) return;
  batch.timer = setTimeout(flush, batch.delay, batch);
  batch.timer.unref();
}

function requeueTrackedActivities(batch, pending) {
  for (const entry of pending) if (entry.tracking) batch.dirty.add(entry);
  batch.delay = Math.max(
    TIME_THRESHOLDS.tools.taskActivityFlushMs,
    Math.min(batch.delay * 2, TIME_THRESHOLDS.tools.taskRecoveryMs),
  );
}

async function flush(batch) {
  batch.timer = undefined;
  batch.flushing = true;
  const pending = [...batch.dirty];
  batch.dirty.clear();
  try {
    await saveActivities(
      pending[0].scope,
      pending.map((entry) => ({ id: entry.record.taskId, activity: entry.activity.snapshot() })),
    );
    batch.delay = TIME_THRESHOLDS.tools.taskActivityFlushMs;
  } catch (error) {
    process.emitWarning(error);
    requeueTrackedActivities(batch, pending);
  } finally {
    batch.flushing = false;
    schedule(batch);
  }
}

export function trackActivity(entry) {
  const key = entry.scope.sessionDir;
  let batch = batches.get(key);
  if (!batch) {
    batch = { users: 0, dirty: new Set(), delay: TIME_THRESHOLDS.tools.taskActivityFlushMs };
    batches.set(key, batch);
  }
  batch.users++;
  entry.tracking = true;
  entry.activity.observe(() => {
    batch.dirty.add(entry);
    schedule(batch);
  });
  return () => {
    if (!entry.tracking) return;
    entry.activity.observe(undefined);
    entry.tracking = false;
    batch.dirty.delete(entry);
    if (!batch.dirty.size) {
      clearTimeout(batch.timer);
      batch.timer = undefined;
    }
    if (!--batch.users) batches.delete(key);
  };
}
