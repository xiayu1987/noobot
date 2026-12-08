/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  computed,
  onBeforeUnmount,
  ref,
  shallowReactive,
  shallowReadonly,
  shallowRef,
  watch,
} from "vue";
import { subscribeSessionArtifactChanges } from "../../session/model/list/sessionArtifactChanges.js";

const REFRESH_QUIET_MS = 1000;
const REFRESH_MAX_WAIT_MS = 5000;

export function useSessionArtifactDirectory({ readSessionId, displayController }) {
  let reader = null;
  let revision = 0;
  let refreshTimer = null;
  let firstInvalidatedAt = null;
  const pages = shallowRef(shallowReactive([]));
  const artifactPages = computed(() => shallowReadonly(pages.value));
  const loading = ref(false);
  const error = ref(null);
  const hasMore = ref(false);
  const scope = computed((previous) => {
    const next = displayController.getArtifactDirectoryScope(readSessionId());
    if (
      next !== null &&
      previous?.sessionId === next.sessionId &&
      previous.ownerId === next.ownerId &&
      previous.generation === next.generation
    )
      return previous;
    return next;
  });

  function retireReader() {
    const owner = reader;
    reader = null;
    if (owner === null) return;
    void owner.dispose().catch(displayController.reportArtifactRetirementFailure);
  }

  async function readPage(observed, operation) {
    loading.value = true;
    error.value = null;
    try {
      const page = await operation();
      if (revision !== observed || page === null) return;
      pages.value.push(Object.freeze(page.events));
      hasMore.value = page.nextCursor !== null;
    } catch (cause) {
      if (revision === observed) error.value = cause.message;
    } finally {
      if (revision === observed) {
        loading.value = false;
        scheduleRefresh();
      }
    }
  }

  function clearRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = null;
    firstInvalidatedAt = null;
  }

  function scheduleRefresh() {
    if (firstInvalidatedAt === null || loading.value || error.value !== null) return;
    clearTimeout(refreshTimer);
    const remaining = firstInvalidatedAt + REFRESH_MAX_WAIT_MS - Date.now();
    refreshTimer = setTimeout(
      () => {
        refreshTimer = null;
        if (!loading.value && error.value === null) void restart();
      },
      Math.max(0, Math.min(REFRESH_QUIET_MS, remaining)),
    );
  }

  function restart() {
    clearRefresh();
    const observed = ++revision;
    const owner = scope.value;
    retireReader();
    pages.value = shallowReactive([]);
    hasMore.value = false;
    return readPage(observed, () => {
      if (owner === null) return null;
      reader = displayController.createArtifactReader(owner.sessionId, owner.ownerId);
      return reader.next();
    });
  }

  function loadPage() {
    if (!loading.value && hasMore.value && error.value === null)
      return readPage(revision, () => reader.next());
  }

  watch(scope, restart, { immediate: true, flush: "sync" });
  const unsubscribe = subscribeSessionArtifactChanges((sessionId) => {
    if (scope.value?.sessionId !== sessionId) return;
    firstInvalidatedAt ??= Date.now();
    scheduleRefresh();
  });
  onBeforeUnmount(() => {
    unsubscribe();
    clearRefresh();
    revision++;
    retireReader();
  });
  return { scope, artifactPages, loading, error, hasMore, loadPage, restart };
}
