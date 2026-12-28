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
    activity.progress = {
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
        activity.progress[field] = progress[field];
    activity.progressAt = Date.now();
  }
  function snapshot() {
    const output = Object.fromEntries(
      [...streams].map(([name, stream]) => [name, redactText(stream.text).slice(-16384)]),
    );
    return {
      ...activity,
      heartbeatAt: Date.now(),
      output,
      latestOutput: output[activity.channel]?.trimEnd().split("\n").at(-1)?.slice(-200),
    };
  }
  return { onOutput, onProgress, snapshot };
}

const tracked = new Map();
let timer;
async function saveSessionActivities(group) {
  const updates = group.map((entry) => ({
    id: entry.record.taskId,
    activity: entry.activity.snapshot(),
  }));
  const requests = await saveActivities(group[0].scope, updates);
  for (const request of requests) {
    const entry = tracked.get(request.taskId);
    if (entry) void entry.onControl(request);
  }
}
function heartbeat() {
  if (timer || !tracked.size) return;
  timer = setTimeout(async () => {
    try {
      const groups = Map.groupBy(tracked.values(), (entry) => entry.scope.sessionDir);
      for (const group of groups.values())
        await saveSessionActivities(group).catch((error) => process.emitWarning(error));
    } finally {
      timer = null;
      heartbeat();
    }
  }, TIME_THRESHOLDS.tools.taskHeartbeatMs);
  timer.unref();
}
export function trackActivity(entry) {
  const { taskId } = entry.record;
  tracked.set(taskId, entry);
  heartbeat();
  return () => {
    tracked.delete(taskId);
  };
}
