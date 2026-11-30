/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  appendRecordToFiles,
  buildBaseRecord,
  resolveLogFilePath,
  resolveTargetLogFiles,
} from "../core/log-writer.js";
import {
  RUNTIME_EVENT_CATEGORIES,
  RUNTIME_EVENT_CHANNELS,
  writeRuntimeEvent,
} from "@noobot/runtime-events";

const SYSTEM_ERROR_LOG_FILE_NAME = "system-error.log";

export function getSystemErrorLogFilePath({ basePath }) {
  return resolveLogFilePath({
    basePath,
    fileName: SYSTEM_ERROR_LOG_FILE_NAME,
  });
}

export async function appendSystemErrorLog({
  basePath,
  workspaceRoot = "",
  userId = "",
  sessionId = "",
  parentSessionId = "",
  persistenceScope = null,
  locationResolver,
  source = "bot",
  event = "system_error",
  message = "",
  stack = "",
  extra = {},
}) {
  const record = {
    ...buildBaseRecord({
      userId,
      sessionId,
      parentSessionId,
      source,
      event,
      message,
      stack,
    }),
    extra: extra && typeof extra === "object" ? extra : {},
  };
  if (sessionId) {
    const result = await writeRuntimeEvent(
      {
        scope: "session",
        userId,
        sessionId,
        parentSessionId,
        persistenceScope,
        source,
        category: RUNTIME_EVENT_CATEGORIES.SYSTEM,
        channel: RUNTIME_EVENT_CHANNELS.DIRECT,
        event,
        data: {
          message,
          stack,
          extra: record.extra,
        },
      },
      { locationResolver },
    );
    if (!result.ok) throw result.error;
  } else {
    const targetFiles = resolveTargetLogFiles({
      basePath,
      workspaceRoot,
      fileName: SYSTEM_ERROR_LOG_FILE_NAME,
    });
    await appendRecordToFiles({
      targetFiles,
      record,
    });
  }
  return record;
}
