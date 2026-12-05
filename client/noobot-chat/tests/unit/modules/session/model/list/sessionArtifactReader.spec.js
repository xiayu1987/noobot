/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { createSessionArtifactReader } from "../../../../../../src/modules/session/model/list/sessionArtifactReader.js";

function fixture() {
  const readPage = vi.fn();
  const release = vi.fn(async () => {});
  return {
    readPage,
    release,
    reader: createSessionArtifactReader({ sessionId: "session", readPage, release }),
  };
}

describe("session artifact snapshot ownership", () => {
  it("shares an in-flight page and releases the actual continuation cursor once", async () => {
    const f = fixture();
    const response = Promise.withResolvers();
    f.readPage.mockReturnValue(response.promise);
    const request = f.reader.next();
    expect(f.reader.next()).toBe(request);
    response.resolve({ page: { events: [], nextCursor: "first" } });
    await request;
    f.readPage.mockResolvedValue({ page: { events: [], nextCursor: "second" } });
    await f.reader.next();
    await Promise.all([f.reader.dispose(), f.reader.dispose()]);
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "second" });
    await expect(f.reader.next()).rejects.toThrow("new snapshot");
  });

  it("waits for a retired request, hides its response and releases its cursor", async () => {
    const f = fixture();
    const response = Promise.withResolvers();
    f.readPage.mockReturnValue(response.promise);
    const request = f.reader.next();
    const closing = f.reader.dispose();
    expect(f.release).not.toHaveBeenCalled();
    response.resolve({ page: { events: [], nextCursor: "retired" } });
    expect(await request).toBeNull();
    await closing;
    expect(f.release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", cursor: "retired" });
  });

  it("does not release an automatically exhausted snapshot", async () => {
    const f = fixture();
    f.readPage.mockResolvedValue({ page: { events: [], nextCursor: null } });
    await f.reader.next();
    expect(await f.reader.next()).toBeNull();
    await f.reader.dispose();
    expect(f.readPage).toHaveBeenCalledTimes(1);
    expect(f.release).not.toHaveBeenCalled();
  });

  it("surfaces release failure and retains ownership for explicit retry", async () => {
    const f = fixture();
    f.readPage.mockResolvedValue({ page: { events: [], nextCursor: "owned" } });
    await f.reader.next();
    f.release.mockRejectedValueOnce(new Error("release failed"));
    await expect(f.reader.dispose()).rejects.toThrow("release failed");
    await f.reader.dispose();
    expect(f.release).toHaveBeenCalledTimes(2);
    expect(f.release).toHaveBeenLastCalledWith({ sessionId: "session", cursor: "owned" });
  });

  it("requires a fresh snapshot after a rejected page instead of replaying the cursor", async () => {
    const f = fixture();
    f.readPage.mockRejectedValue(new Error("page invalid and revoked"));
    await expect(f.reader.next()).rejects.toThrow("revoked");
    await expect(f.reader.next()).rejects.toThrow("new snapshot");
    await f.reader.dispose();
    expect(f.readPage).toHaveBeenCalledTimes(1);
    expect(f.release).not.toHaveBeenCalled();
  });
});
