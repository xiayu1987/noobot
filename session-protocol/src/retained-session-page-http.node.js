/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { finished } from "node:stream/promises";
import { SESSION_PAGE_CURSOR_OWNERSHIP } from "./retained-session-page.js";

export async function sendRetainedSessionPage(
  res,
  { cursor, read, send, release, ownedCursor = SESSION_PAGE_CURSOR_OWNERSHIP.fromResponse },
) {
  if (res.destroyed) {
    if (cursor !== null) await release(cursor);
    return;
  }
  const page = await read();
  await writeRetainedSessionPage(res, page, { send, release, ownedCursor });
}

async function releaseFailedResponse(release, cursor, sendFailure) {
  try {
    await release(cursor);
  } catch (error) {
    if (!sendFailure) throw error;
    throw new AggregateError([sendFailure.error, error], "Page response and release failed", {
      cause: sendFailure.error,
    });
  }
}

async function writeRetainedSessionPage(res, page, { send, release, ownedCursor }) {
  let sendFailure;
  try {
    if (!res.destroyed) {
      send(page);
      await finished(res, { cleanup: true });
    }
  } catch (error) {
    sendFailure = { error };
  }
  const cursor = ownedCursor(page);
  if (!res.writableFinished && cursor != null) {
    await releaseFailedResponse(release, cursor, sendFailure);
  }
  if (sendFailure && sendFailure.error?.code !== "ERR_STREAM_PREMATURE_CLOSE")
    throw sendFailure.error;
}
