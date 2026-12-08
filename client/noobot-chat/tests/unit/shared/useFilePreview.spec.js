/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, expect, it, vi } from "vitest";
import {
  createFilePreviewState,
  readFilePreviewBlob,
  readFilePreviewText,
  remoteFilePreviewResource,
} from "../../../src/shared/composables/useFilePreview.js";
import { describeFilePreview } from "@noobot/attachment-protocol/preview";

const descriptor = (name) => ({ name, ...describeFilePreview({ name }) });
const source = (name, fetchResponse, resourceUrl) => async () => ({
  descriptor: descriptor(name),
  readText: async (signal) => readFilePreviewText(await fetchResponse(signal), descriptor(name)),
  editable: false,
  authorizeResource: async () => ({ url: resourceUrl, expiresAt: Date.now() + 3600000 }),
});
const response = (content) => new Response(content);
const streamResponse = (reader, headers) => ({
  headers: new Headers(headers),
  body: { getReader: () => reader },
});
afterEach(() => vi.restoreAllMocks());

it("aborts the previous request and never publishes its late result", async () => {
  const preview = createFilePreviewState();
  let finish;
  let signal;
  const old = preview.load(
    source("old.txt", (requestSignal) => {
      signal = requestSignal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    }),
  );
  await Promise.resolve();
  await preview.load(source("new.txt", async () => response("new")));
  expect(signal.aborted).toBe(true);
  finish(response("old"));
  await old;
  expect(preview.state.textContent.value).toBe("new");
  expect(preview.state.name.value).toBe("new.txt");
  expect(preview.state.loading.value).toBe(false);
});

it("hands media to the browser without fetching or buffering it and clears the URL on close", async () => {
  const fetchResponse = vi.fn();
  const preview = createFilePreviewState();
  await preview.load(source("clip.mp4", fetchResponse, "/authorized/video"));
  expect(preview.state.url.value).toBe("/authorized/video");
  await preview.load(source("image.png", fetchResponse, "/authorized/image"));
  expect(preview.state.url.value).toBe("/authorized/image");
  expect(fetchResponse).not.toHaveBeenCalled();
  preview.reset();
  expect(preview.state.url.value).toBe("");
  expect(preview.state.visible.value).toBe(false);
});

it("reads a PDF once without obtaining a ticket and revokes its URL when closed", async () => {
  vi.useFakeTimers();
  const preview = createFilePreviewState();
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const file = descriptor("report.pdf");
  const fetchResource = vi.fn(
    async () =>
      new Response("%PDF", {
        headers: { "content-type": "application/pdf" },
      }),
  );
  const authorizeResource = vi.fn();
  try {
    await preview.load(async () => ({
      descriptor: file,
      ...remoteFilePreviewResource(file, { fetchResource, authorizeResource }),
    }));
    await vi.advanceTimersByTimeAsync(3600000);
    expect(preview.state.error.value).toBe("");
    expect(preview.state.url.value).toBe("blob:pdf");
    expect(create).toHaveBeenCalledOnce();
    expect(fetchResource).toHaveBeenCalledOnce();
    expect(authorizeResource).not.toHaveBeenCalled();
    preview.state.visible.value = false;
    expect(preview.state.url.value).toBe("");
    expect(fetchResource.mock.calls[0][0].aborted).toBe(true);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:pdf");
  } finally {
    preview.reset();
    vi.useRealTimers();
  }
});

it.each([
  [() => new Response(null, { status: 403 }), "HTTP 403"],
  [() => new Response("12345"), "FILE_PREVIEW_TOO_LARGE"],
])("fails a PDF read without publishing an object URL", async (fetchResource, message) => {
  const preview = createFilePreviewState();
  const file = { ...descriptor("report.pdf"), maxBytes: 4 };
  await preview.load(async () => ({
    descriptor: file,
    ...remoteFilePreviewResource(file, { fetchResource, authorizeResource: vi.fn() }),
  }));
  expect(preview.state.error.value).toBe(message);
  expect(preview.state.url.value).toBe("");
});

it("rejects malformed UTF-8 without replacing source bytes", async () => {
  const preview = createFilePreviewState();
  await preview.load(source("bad.txt", async () => response(new Uint8Array([255]))));
  expect(preview.state.error.value).not.toBe("");
  expect(preview.state.textContent.value).toBe("");
});

it("cancels an oversized response even with no content length", async () => {
  const cancel = vi.fn();
  const releaseLock = vi.fn();
  const read = vi.fn().mockResolvedValue({ done: false, value: new Uint8Array(5) });
  const onBytes = vi.fn();
  await expect(
    readFilePreviewBlob(streamResponse({ read, cancel, releaseLock }), 4, onBytes),
  ).rejects.toThrow("FILE_PREVIEW_TOO_LARGE");
  expect(read).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledOnce();
  expect(releaseLock).toHaveBeenCalledOnce();
  expect(onBytes).toHaveBeenCalledWith(5);
});

it("cancels the body when the aggregate preview budget rejects a chunk", async () => {
  const cancel = vi.fn();
  const releaseLock = vi.fn();
  const read = vi.fn().mockResolvedValue({ done: false, value: new Uint8Array(2) });
  const budgetExceeded = new Error("FILE_PREVIEW_RESOURCE_BUDGET_EXCEEDED");
  await expect(
    readFilePreviewBlob(streamResponse({ read, cancel, releaseLock }), 4, () => {
      throw budgetExceeded;
    }),
  ).rejects.toBe(budgetExceeded);
  expect(read).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(budgetExceeded);
  expect(releaseLock).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "preserves the primary failure when cancellation fails (announced: %s)",
  async (announced) => {
    const cancelError = new Error("transport cancellation failed");
    const budgetError = new Error("FILE_PREVIEW_RESOURCE_BUDGET_EXCEEDED");
    const cancel = vi.fn().mockRejectedValue(cancelError);
    const releaseLock = vi.fn();
    const read = vi.fn().mockResolvedValue({ done: false, value: new Uint8Array(2) });
    const headers = announced ? { "content-length": "5" } : {};
    const onBytes = vi.fn(() => {
      throw budgetError;
    });
    await expect(
      readFilePreviewBlob(streamResponse({ read, cancel, releaseLock }, headers), 4, onBytes),
    ).rejects.toMatchObject({
      name: "AggregateError",
      message: announced ? "FILE_PREVIEW_TOO_LARGE" : budgetError.message,
      errors: [announced ? expect.any(Error) : budgetError, cancelError],
    });
    expect(read).toHaveBeenCalledTimes(announced ? 0 : 1);
    expect(cancel).toHaveBeenCalledOnce();
    expect(releaseLock).toHaveBeenCalledOnce();
  },
);

it("propagates a stream failure once when cancellation rejects with the same error", async () => {
  const failure = new Error("transport read failed");
  const read = vi.fn().mockRejectedValue(failure);
  const cancel = vi.fn().mockRejectedValue(failure);
  const releaseLock = vi.fn();
  await expect(readFilePreviewBlob(streamResponse({ read, cancel, releaseLock }), 4)).rejects.toBe(
    failure,
  );
  expect(cancel).toHaveBeenCalledExactlyOnceWith(failure);
  expect(releaseLock).toHaveBeenCalledOnce();
});

it("reads a bodyless response as empty bytes", async () => {
  const empty = new Response(null, { headers: { "content-type": "text/plain" } });
  const blob = await readFilePreviewBlob(empty, 4);
  expect(blob.size).toBe(0);
  expect(blob.type).toBe("text/plain");
});

it("renews resource access before expiry and cancels renewal when the document closes", async () => {
  vi.useFakeTimers();
  const preview = createFilePreviewState();
  const authorizeResource = vi.fn(async () => ({
    url: `/ticket/${Date.now()}`,
    expiresAt: Date.now() + 1000,
  }));
  try {
    await preview.load(async () => ({ descriptor: descriptor("clip.mp4"), authorizeResource }));
    const first = preview.state.url.value;
    await vi.advanceTimersByTimeAsync(500);
    expect(authorizeResource).toHaveBeenCalledTimes(2);
    expect(preview.state.url.value).not.toBe(first);
    authorizeResource.mockRejectedValueOnce(new Error("session expired"));
    await vi.advanceTimersByTimeAsync(500);
    expect(preview.state.error.value).toBe("session expired");
    preview.reset();
    await vi.advanceTimersByTimeAsync(2000);
    expect(authorizeResource).toHaveBeenCalledTimes(3);
  } finally {
    preview.reset();
    vi.useRealTimers();
  }
});

it("preserves resource MIME after bounded streaming reads", async () => {
  const onBytes = vi.fn();
  const blob = await readFilePreviewBlob(
    new Response("image", { headers: { "content-type": "image/png" } }),
    100,
    onBytes,
  );
  expect(blob.type).toBe("image/png");
  expect(blob.size).toBe(5);
  expect(onBytes).toHaveBeenCalledWith(5);
});

it("releases local resource URLs on replacement and ignores late Blob reads", async () => {
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:local");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const preview = createFilePreviewState();
  const local = (readBlob) => async () => ({ descriptor: descriptor("icon.svg"), readBlob });
  await preview.load(local(async () => new Blob(["svg"])));
  expect(preview.state.url.value).toBe("blob:local");
  const pending = Promise.withResolvers();
  const stale = preview.load(local(() => pending.promise));
  await Promise.resolve();
  expect(revoke).toHaveBeenCalledWith("blob:local");
  preview.reset();
  pending.resolve(new Blob(["late"]));
  await stale;
  expect(create).toHaveBeenCalledOnce();
  expect(preview.state.url.value).toBe("");
});

it("rejects ambiguous resource sources rather than silently choosing one", async () => {
  const preview = createFilePreviewState();
  await preview.load(async () => ({
    descriptor: descriptor("icon.svg"),
    readBlob: vi.fn(),
    authorizeResource: vi.fn(),
  }));
  expect(preview.state.error.value).toBe("FILE_PREVIEW_RESOURCE_SOURCE_AMBIGUOUS");
});
