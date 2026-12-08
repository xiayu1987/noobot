/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, ref } from "vue";
import {
  FILE_PREVIEW_STREAMED_TYPES,
  FILE_PREVIEW_URL_TYPES,
} from "@noobot/attachment-protocol/preview";

export function remoteFilePreviewResource(descriptor, { fetchResource, authorizeResource }) {
  if (!FILE_PREVIEW_URL_TYPES.has(descriptor.type)) return {};
  if (FILE_PREVIEW_STREAMED_TYPES.has(descriptor.type)) return { authorizeResource };
  return {
    readBlob: async (signal) => {
      const response = await fetchResource(signal);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return readFilePreviewBlob(response, descriptor.maxBytes);
    },
  };
}

export function createFilePreviewState() {
  const visible = ref(false);
  const state = {
    visible: computed({
      get: () => visible.value,
      set: (open) => {
        if (!open) reset();
      },
    }),
    descriptor: ref({ name: "", type: "", language: "plaintext" }),
    url: ref(""),
    editable: ref(false),
    loading: ref(false),
    error: ref(""),
    textContent: ref(""),
  };
  state.name = computed(() => state.descriptor.value.name);
  let generation = 0;
  let request = null;
  let renewal = null;
  let objectUrl = null;
  function clearResource() {
    generation += 1;
    clearTimeout(renewal);
    renewal = null;
    request?.abort();
    request = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    for (const key of ["url", "error", "textContent"]) state[key].value = "";
    state.descriptor.value = { name: "", type: "", language: "plaintext" };
    state.editable.value = false;
    state.loading.value = false;
  }
  function reset() {
    clearResource();
    visible.value = false;
  }
  function publishText(content, editable, current) {
    if (current !== generation) return;
    state.textContent.value = content;
    state.editable.value = editable;
  }
  async function authorize(authorizeResource, current, signal) {
    const access = await authorizeResource(signal);
    if (current !== generation) return;
    if (!access.url || !Number.isFinite(access.expiresAt) || access.expiresAt <= Date.now())
      throw new Error("FILE_PREVIEW_RESOURCE_AUTHORIZATION_INVALID");
    state.url.value = access.url;
    renewal = setTimeout(
      async () => {
        try {
          await authorize(authorizeResource, current, signal);
        } catch (error) {
          if (current === generation) state.error.value = error.message;
        }
      },
      (access.expiresAt - Date.now()) / 2,
    );
  }
  async function load(source) {
    clearResource();
    const current = generation;
    request = new AbortController();
    visible.value = true;
    state.loading.value = true;
    try {
      const result = await source(request.signal);
      if (current !== generation) return;
      const { descriptor, readText, editable } = result;
      state.descriptor.value = descriptor;
      if (descriptor.overLimit) throw new Error("FILE_PREVIEW_TOO_LARGE");
      if (FILE_PREVIEW_URL_TYPES.has(descriptor.type)) {
        await loadResource(result, current, request.signal);
        return;
      }
      const content = await readText(request.signal);
      publishText(content, editable, current);
    } catch (error) {
      if (current === generation) state.error.value = error.message;
    } finally {
      if (current === generation) state.loading.value = false;
    }
  }
  async function loadResource({ descriptor, readBlob, authorizeResource }, current, signal) {
    if (readBlob && authorizeResource) throw new Error("FILE_PREVIEW_RESOURCE_SOURCE_AMBIGUOUS");
    if (!readBlob) {
      if (!authorizeResource || !FILE_PREVIEW_STREAMED_TYPES.has(descriptor.type))
        throw new Error("FILE_PREVIEW_RESOURCE_UNAVAILABLE");
      await authorize(authorizeResource, current, signal);
      return;
    }
    const blob = await readBlob(signal);
    if (current !== generation) return;
    if (blob.size > descriptor.maxBytes) throw new Error("FILE_PREVIEW_TOO_LARGE");
    objectUrl = URL.createObjectURL(blob);
    state.url.value = objectUrl;
  }
  return { state, reset, load };
}

export async function readFilePreviewText(response, descriptor) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await readFilePreviewBlob(response, descriptor.maxBytes);
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    await blob.arrayBuffer(),
  );
}

async function readPreviewChunks(reader, checkBytes) {
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    bytes += value.byteLength;
    checkBytes(bytes);
    chunks.push(value);
  }
}

function assertPreviewSize(bytes, maxBytes) {
  if (bytes > maxBytes) throw new Error("FILE_PREVIEW_TOO_LARGE");
}

function createPreviewByteCheck(maxBytes, onBytes) {
  if (onBytes === undefined) return (bytes) => assertPreviewSize(bytes, maxBytes);
  return (bytes) => {
    onBytes(bytes);
    assertPreviewSize(bytes, maxBytes);
  };
}

async function cancelFailedPreviewRead(reader, readFailure) {
  try {
    await reader.cancel(readFailure);
  } catch (cancelFailure) {
    if (cancelFailure === readFailure) return;
    throw new AggregateError([readFailure, cancelFailure], readFailure.message);
  }
}

export async function readFilePreviewBlob(response, maxBytes, onBytes) {
  const declaredSize = Number(response.headers.get("content-length"));
  const type = response.headers.get("content-type") ?? "";
  if (!response.body) {
    assertPreviewSize(declaredSize, maxBytes);
    return new Blob([], { type });
  }
  const reader = response.body.getReader();
  try {
    assertPreviewSize(declaredSize, maxBytes);
    const checkBytes = createPreviewByteCheck(maxBytes, onBytes);
    return new Blob(await readPreviewChunks(reader, checkBytes), { type });
  } catch (cause) {
    await cancelFailedPreviewRead(reader, cause);
    throw cause;
  } finally {
    reader.releaseLock();
  }
}
