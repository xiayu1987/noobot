/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { createSessionDisplayWindow } from "../../../../../../src/modules/session/model/list/sessionDisplayWindow.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function fixture() {
  const bytes = new Uint8Array(new TextEncoder().encode(JSON.stringify("你好，分页")));
  const row = { messageUid: "message", contentReference: "version", contentBytes: bytes.length };
  const page = {
    sessionId: "session",
    messages: [row],
    replayPresentations: [],
    snapshotCursor: "snapshot",
    nextCursor: "first",
  };
  const start = vi.fn(async () => ({ page, serverNow: 1 }));
  const readPage = vi.fn();
  const release = vi.fn(async () => {});
  const readContent = vi.fn(async ({ byteOffset }) => {
    const chunk = bytes.slice(byteOffset, byteOffset + 2);
    const nextByteOffset = byteOffset + chunk.length;
    return { bytes: chunk, nextByteOffset, hasMore: nextByteOffset < bytes.length };
  });
  const onRetirementFailure = vi.fn();
  const access = { start, readPage, release, readContent };
  const window = createSessionDisplayWindow({ onRetirementFailure });
  const commitSnapshot = vi.fn(() => () => {});
  return {
    row,
    page,
    start,
    readPage,
    release,
    readContent,
    commitSnapshot,
    onRetirementFailure,
    window: {
      ...window,
      refresh: (sessionId, reconcileTurnScopeIds) =>
        window.refresh({ sessionId, reconcileTurnScopeIds, commitSnapshot, access }),
    },
  };
}

describe("retained session display window", () => {
  it("drains the in-flight body page on disposal without fetching any further pages", async () => {
    const f = fixture();
    await f.window.refresh("session", []);
    const page = deferred();
    f.readContent.mockReturnValueOnce(page.promise);
    const reading = f.window.readMessageContent(f.row);
    await vi.waitFor(() => expect(f.readContent).toHaveBeenCalledTimes(1));
    const disposing = f.window.dispose();
    try {
      await Promise.resolve();
      await Promise.resolve();
      expect(f.release).not.toHaveBeenCalled();
    } finally {
      page.resolve({ bytes: Uint8Array.of(34), nextByteOffset: 1, hasMore: true });
      await disposing;
    }
    await expect(reading).resolves.toBeUndefined();
    expect(f.readContent).toHaveBeenCalledTimes(1);
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "snapshot" });
  });

  it("stops other body reads when a stale reference invalidates their shared window", async () => {
    const f = fixture();
    const other = { ...f.row, messageUid: "other" };
    f.page.messages.push(other);
    const owner = await f.window.refresh("session", []);
    const page = deferred();
    const conflict = Object.assign(new Error("Content version changed"), {
      status: 409,
      serverErrorCode: "SESSION_MESSAGE_CONTENT_VERSION_CONFLICT",
    });
    f.readContent.mockReturnValueOnce(page.promise).mockRejectedValueOnce(conflict);
    const reading = expect(f.window.readMessageContent(other)).rejects.toBe(conflict);
    const invalidated = expect(f.window.readMessageContent(f.row)).rejects.toBe(conflict);
    try {
      await vi.waitFor(() => expect(owner.snapshotFailure).toBe(conflict));
      expect(f.release).not.toHaveBeenCalled();
    } finally {
      page.resolve({ bytes: Uint8Array.of(34), nextByteOffset: 1, hasMore: true });
      await Promise.all([reading, invalidated]);
    }
    expect(f.readContent).toHaveBeenCalledTimes(2);
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it("rebuilds the history window after a body version conflict without retrying the old reference", async () => {
    const f = fixture();
    const owner = await f.window.refresh("session", []);
    const conflict = Object.assign(new Error("Content version changed"), {
      status: 409,
      serverErrorCode: "SESSION_MESSAGE_CONTENT_VERSION_CONFLICT",
    });
    f.readContent.mockRejectedValueOnce(conflict);
    await expect(f.window.readMessageContent(f.row)).rejects.toBe(conflict);
    expect(owner.snapshotFailure).toBe(conflict);
    await expect(f.window.readMessageContent(f.row)).rejects.toBe(conflict);
    expect(f.readContent).toHaveBeenCalledTimes(1);
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "snapshot" });

    const row = { ...f.row, contentReference: "new-version" };
    f.start.mockResolvedValueOnce({
      page: { ...f.page, messages: [row], snapshotCursor: "new-snapshot" },
      serverNow: 2,
    });
    const replacement = await f.window.refresh("session", []);
    expect(replacement.snapshotFailure).toBeNull();
    await expect(f.window.readMessageContent(row)).resolves.toBe("你好，分页");
    expect(f.readContent).toHaveBeenLastCalledWith(expect.objectContaining({ row }));
    await f.window.dispose();
    expect(f.release.mock.calls.map(([request]) => request.cursor)).toEqual([
      "snapshot",
      "new-snapshot",
    ]);
  });
  it("keeps the applied snapshot readable when a replacement fails or is rejected", async () => {
    const f = fixture();
    const owner = await f.window.refresh("session", []);
    f.start.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      page: { ...f.page, snapshotCursor: "rejected" },
      serverNow: 2,
    });
    await expect(f.window.refresh("session", [])).rejects.toThrow("offline");
    expect(f.window.getCurrent()).toBe(owner);
    expect(f.release).not.toHaveBeenCalled();
    f.commitSnapshot.mockReturnValueOnce(null);
    await expect(f.window.refresh("session", [])).resolves.toBeNull();
    expect(f.window.getCurrent()).toBe(owner);
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "rejected" });
    expect(await f.window.readResources(owner, async () => "available")).toBe("available");
    f.readPage.mockResolvedValue({
      page: { ...f.page, messages: [], nextCursor: null },
      serverNow: 2,
    });
    expect(await f.window.loadOlder()).toBe(owner);
  });

  it("releases an unadmitted snapshot when the admission check throws", async () => {
    const f = fixture();
    const owner = await f.window.refresh("session", []);
    const admissionFailure = new Error("invalid observed version");
    const releaseFailure = new Error("release unavailable");
    f.start.mockResolvedValueOnce({
      page: { ...f.page, snapshotCursor: "unadmitted" },
      serverNow: 2,
    });
    f.commitSnapshot.mockImplementationOnce(() => {
      throw admissionFailure;
    });
    f.release.mockRejectedValueOnce(releaseFailure);
    await expect(f.window.refresh("session", [])).rejects.toMatchObject({
      errors: [admissionFailure, releaseFailure],
    });
    expect(f.window.getCurrent()).toBe(owner);
    await f.window.dispose();
    expect(f.release.mock.calls.map(([request]) => request.cursor).sort()).toEqual([
      "snapshot",
      "unadmitted",
      "unadmitted",
    ]);
  });
  it.each(["refresh", "pagination failure"])(
    "waits for borrowed resource reads before release on %s",
    async (action) => {
      const f = fixture();
      const owner = await f.window.refresh("session", []);
      const resource = deferred();
      const reading = f.window.readResources(owner, () => resource.promise);
      const failure = new Error("page failed");
      f.readPage.mockRejectedValue(failure);
      const transition =
        action === "refresh"
          ? f.window.refresh("other", [])
          : f.window.loadOlder().catch((error) => error);
      if (action === "refresh") await transition;
      else await Promise.resolve();
      expect(f.release).not.toHaveBeenCalled();
      resource.resolve("resources");
      if (action === "refresh") await expect(reading).resolves.toBeNull();
      else await expect(reading).rejects.toBe(failure);
      expect(await transition).toBe(action === "refresh" ? f.window.getCurrent() : failure);
      await vi.waitFor(() =>
        expect(f.release).toHaveBeenCalledExactlyOnceWith({
          sessionId: "session",
          cursor: "snapshot",
        }),
      );
    },
  );

  it("retires resource and history reads on HTTP 410 until a fresh snapshot is requested", async () => {
    const f = fixture();
    f.page.nextCursor = null;
    const owner = await f.window.refresh("session", []);
    const expired = Object.assign(new Error("expired"), {
      status: 410,
      serverErrorCode: "SESSION_PAGE_SNAPSHOT_EXPIRED",
    });
    const read = vi.fn().mockRejectedValueOnce(expired).mockResolvedValue("restored");
    await expect(f.window.readResources(owner, read)).rejects.toBe(expired);
    expect(owner.snapshotFailure).toBe(expired);
    await expect(f.window.readResources(owner, read)).rejects.toBe(expired);
    expect(f.release).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    await expect(f.window.loadOlder()).rejects.toBe(expired);
    const replacement = await f.window.refresh("session", []);
    expect(replacement.snapshotFailure).toBeNull();
    expect(await f.window.readResources(replacement, read)).toBe("restored");
  });

  it("shares release between resource expiry, a continuation and a concurrent replacement", async () => {
    const f = fixture();
    const owner = await f.window.refresh("session", []);
    const release = deferred();
    const page = deferred();
    const expired = Object.assign(new Error("expired"), {
      status: 410,
      serverErrorCode: "SESSION_PAGE_SNAPSHOT_EXPIRED",
    });
    f.release.mockReturnValue(release.promise);
    f.readPage.mockReturnValue(page.promise);
    const oldPage = f.window.loadOlder();
    const resources = expect(
      f.window.readResources(owner, () => Promise.reject(expired)),
    ).rejects.toBe(expired);
    await vi.waitFor(() => expect(owner.snapshotFailure).toBe(expired));
    expect(f.release).not.toHaveBeenCalled();
    const replacement = await f.window.refresh("other", []);
    expect(f.release).not.toHaveBeenCalled();
    page.reject(new Error("old page"));
    release.resolve();
    await expect(oldPage).resolves.toBeNull();
    await resources;
    expect(f.release).toHaveBeenCalledTimes(1);
    expect(f.window.getCurrent()).toBe(replacement);
  });
  it("reads metadata without fetching message bodies; requested bodies are deduplicated", async () => {
    const f = fixture();
    const state = await f.window.refresh("session", []);
    expect(state.messages).toEqual([f.row]);
    expect(f.readContent).not.toHaveBeenCalled();
    const first = f.window.readMessageContent(f.row);
    expect(f.window.readMessageContent(f.row)).toBe(first);
    expect(await first).toBe("你好，分页");
    await f.window.readMessageContent(f.row);
    expect(f.readContent).toHaveBeenCalledTimes(Math.ceil(f.row.contentBytes / 2));
  });

  it("prepends pages once, shares continuation requests and releases the snapshot handle", async () => {
    const f = fixture();
    await f.window.refresh("session", []);
    const result = deferred();
    f.readPage.mockReturnValue(result.promise);
    const older = f.window.loadOlder();
    expect(f.window.loadOlder()).toBe(older);
    result.resolve({
      page: { ...f.page, messages: [{ messageUid: "older" }], nextCursor: "second" },
      serverNow: 2,
    });
    expect((await older).messages.map((row) => row.messageUid)).toEqual(["older", "message"]);
    await f.window.dispose();
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "snapshot" });
  });

  it("refreshes before an obsolete continuation completes, but releases its cursor afterward", async () => {
    const f = fixture();
    await f.window.refresh("session", []);
    const result = deferred();
    f.readPage.mockReturnValue(result.promise);
    const older = f.window.loadOlder();
    const replacement = await f.window.refresh("session", []);
    expect(replacement.messages).toEqual([f.row]);
    expect(f.release).not.toHaveBeenCalled();
    result.resolve({ page: { ...f.page, nextCursor: "second" }, serverNow: 2 });
    expect(await older).toBeNull();
    await vi.waitFor(() =>
      expect(f.release).toHaveBeenCalledExactlyOnceWith({
        sessionId: "session",
        cursor: "snapshot",
      }),
    );
  });

  it("an obsolete failed continuation cannot clear a newer window or release its snapshot", async () => {
    const f = fixture();
    await f.window.refresh("session", []);
    const result = deferred();
    f.readPage.mockReturnValue(result.promise);
    const older = f.window.loadOlder();
    const refresh = f.window.refresh("session", []);
    const newest = f.window.refresh("other", []);
    expect(f.start).toHaveBeenCalledTimes(1);
    const newestState = await newest;
    expect(f.release).not.toHaveBeenCalled();
    result.reject(new Error("old request"));
    await expect(older).resolves.toBeNull();
    expect(await refresh).toBeNull();
    expect(newestState.snapshotFailure).toBeNull();
    expect(await f.window.readMessageContent(newestState.messages[0])).toBe("你好，分页");
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "snapshot" });
  });

  it("keeps loaded bodies readable after a page failure and requires refresh to resume history", async () => {
    const f = fixture();
    const unread = { ...f.row, messageUid: "unread" };
    f.page.messages.push(unread);
    const state = await f.window.refresh("session", []);
    const loaded = await f.window.readMessageContent(state.messages[0]);
    const error = new Error("cursor expired");
    f.readPage.mockRejectedValue(error);
    await expect(f.window.loadOlder()).rejects.toBe(error);
    expect(await f.window.readMessageContent(state.messages[0])).toBe(loaded);
    const contentReads = f.readContent.mock.calls.length;
    await expect(f.window.readMessageContent(unread)).rejects.toBe(error);
    expect(f.readContent).toHaveBeenCalledTimes(contentReads);
    await expect(f.window.loadOlder()).rejects.toBe(error);
    expect(f.readPage).toHaveBeenCalledTimes(1);
    await f.window.refresh("session", []);
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "snapshot" });
    f.readPage.mockResolvedValue({
      page: { ...f.page, messages: [], nextCursor: null },
      serverNow: 2,
    });
    await f.window.loadOlder();
    await f.window.dispose();
    expect(f.release).toHaveBeenCalledTimes(2);
  });

  it("retries release after a transport failure without assuming the server closed the snapshot", async () => {
    const f = fixture();
    await f.window.refresh("session", []);
    const transportError = new Error("response lost");
    const releaseError = new Error("release lost");
    f.readPage.mockRejectedValueOnce(transportError);
    f.release.mockRejectedValueOnce(releaseError);
    await expect(f.window.loadOlder()).rejects.toMatchObject({
      errors: [transportError, releaseError],
    });
    await f.window.dispose();
    expect(f.release).toHaveBeenCalledTimes(2);
    expect(f.release).toHaveBeenLastCalledWith({ sessionId: "session", cursor: "snapshot" });
  });

  it("reclaims the invalidated snapshot before requesting a replacement", async () => {
    const f = fixture();
    const owner = await f.window.refresh("session", []);
    f.readPage.mockRejectedValueOnce(new Error("continuation lost"));
    f.release.mockRejectedValueOnce(new Error("release lost"));
    await expect(f.window.loadOlder()).rejects.toBeInstanceOf(AggregateError);
    f.start.mockImplementationOnce(async () => {
      if (!owner.cursorReleased) throw new Error("snapshot capacity exhausted");
      return { page: f.page, serverNow: 2 };
    });
    const replacement = await f.window.refresh("session", []);
    expect(replacement).not.toBe(owner);
    expect(f.release).toHaveBeenCalledTimes(2);
    expect(replacement.snapshotFailure).toBeNull();
  });

  it("does not finish disposal until a late start cursor has been released", async () => {
    const f = fixture();
    const result = deferred();
    f.start.mockReturnValue(result.promise);
    const refresh = f.window.refresh("session", []);
    await Promise.resolve();
    expect(f.start).toHaveBeenCalledOnce();
    const release = deferred();
    f.release.mockReturnValueOnce(release.promise);
    const completed = vi.fn();
    const disposal = f.window.dispose().then(completed);
    result.resolve({ page: f.page, serverNow: 1 });
    await vi.waitFor(() => expect(f.release).toHaveBeenCalledOnce());
    expect(completed).not.toHaveBeenCalled();
    release.resolve();
    await disposal;
    expect(await refresh).toBeNull();
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "snapshot" });
  });

  it("reports failed retirement without invalidating the replacement and retries cleanup", async () => {
    const f = fixture();
    await f.window.refresh("session", []);
    f.start.mockResolvedValueOnce({
      page: { ...f.page, snapshotCursor: "candidate" },
      serverNow: 2,
    });
    const failure = new Error("release failed");
    f.release.mockRejectedValueOnce(failure);
    const replacement = await f.window.refresh("session", []);
    expect(f.start).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(f.onRetirementFailure).toHaveBeenCalledExactlyOnceWith(failure));
    expect(f.window.getCurrent()).toBe(replacement);
    expect(await f.window.readResources(replacement, async () => "available")).toBe("available");
    await f.window.dispose();
    expect(f.release).toHaveBeenCalledTimes(3);
    expect(f.release).toHaveBeenNthCalledWith(2, { sessionId: "session", cursor: "snapshot" });
    expect(f.release).toHaveBeenLastCalledWith({ sessionId: "session", cursor: "candidate" });
  });

  it("retries a failed late response release on disposal", async () => {
    const f = fixture();
    const result = deferred();
    f.start.mockReturnValue(result.promise);
    const refresh = f.window.refresh("session", []);
    await Promise.resolve();
    const disposal = f.window.dispose();
    f.release.mockRejectedValueOnce(new Error("late release failed"));
    result.resolve({ page: f.page, serverNow: 1 });
    await expect(refresh).rejects.toThrow("late release failed");
    await disposal;
    expect(f.release).toHaveBeenCalledTimes(2);
    expect(f.release).toHaveBeenLastCalledWith({ sessionId: "session", cursor: "snapshot" });
  });

  it("keeps out-of-window replay bodies and first-page facts across history pages", async () => {
    const f = fixture();
    const replay = {
      ...f.row,
      messageUid: "replay",
      role: "assistant",
      presentationMessageId: "p-replay",
    };
    f.page.replayPresentations = [replay];
    f.page.title = "snapshot title";
    await f.window.refresh("session", ["turn"]);
    expect(await f.window.readMessageContent(replay)).toBe("你好，分页");
    f.readPage.mockResolvedValue({
      page: { ...f.page, messages: [{ ...replay }], nextCursor: null },
      serverNow: 2,
    });
    const older = await f.window.loadOlder();
    expect(older.start.title).toBe("snapshot title");
    expect(older.messages[0]).toBe(replay);
    expect(older.messages.map((row) => row.messageUid)).toEqual(["replay", "message"]);
    await f.window.readMessageContent(older.messages[0]);
    expect(f.readContent).toHaveBeenCalledTimes(Math.ceil(f.row.contentBytes / 2));
  });

  it.each([new Uint8Array(), new Uint8Array(100)])(
    "rejects nonadvancing or oversized body chunks",
    async (chunk) => {
      const f = fixture();
      await f.window.refresh("session", []);
      f.readContent.mockResolvedValue({
        bytes: chunk,
        nextByteOffset: chunk.length,
        hasMore: true,
      });
      await expect(f.window.readMessageContent(f.row)).rejects.toThrow();
    },
  );
  it("releases the snapshot when local continuation validation fails", async () => {
    const f = fixture();
    await f.window.refresh("session", []);
    f.readPage.mockResolvedValue({ page: { ...f.page, nextCursor: "new-cursor" }, serverNow: 2 });
    await expect(f.window.loadOlder()).rejects.toThrow("repeated");
    expect(f.release).toHaveBeenCalledExactlyOnceWith({
      sessionId: "session",
      cursor: "snapshot",
    });
    await f.window.dispose();
    expect(f.release).toHaveBeenCalledTimes(1);
  });
});
