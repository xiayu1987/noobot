/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, ref, watch } from "vue";
import {
  animationRuntimeState,
  applyAnimationRuntimeEvent,
  resetAnimationRuntimeState,
} from "./animationState.js";

export function setupCharacterSessionArtifactPanel(readContext) {
  const loading = ref(false);
  const error = ref(null);
  const hasMore = ref(false);
  let reader = null;
  let revision = 0;
  const cards = computed(() =>
    animationRuntimeState.sessionId === readContext().sessionId ? animationRuntimeState.cards : [],
  );

  async function retireReader() {
    const owner = reader;
    if (owner === null) return;
    await owner.dispose();
    if (reader === owner) reader = null;
  }

  async function readUntilVisibleOrExhausted(owner, observedRevision) {
    do {
      const page = await owner.next();
      if (revision !== observedRevision) return false;
      for (const event of page.events) applyAnimationRuntimeEvent(event.envelope);
      hasMore.value = page.nextCursor !== null;
    } while (hasMore.value && cards.value.length === 0);
    return true;
  }

  async function loadPage() {
    if (loading.value || !hasMore.value) return;
    const owner = reader;
    const observedRevision = revision;
    loading.value = true;
    try {
      if (await readUntilVisibleOrExhausted(owner, observedRevision)) error.value = null;
    } catch (cause) {
      if (revision === observedRevision) error.value = cause.message;
    } finally {
      if (revision === observedRevision) loading.value = false;
    }
  }

  async function restart() {
    const observedRevision = ++revision;
    const { sessionId, sessionGeneration, createArtifactReader } = readContext();
    loading.value = true;
    hasMore.value = false;
    if (animationRuntimeState.sessionId !== sessionId) resetAnimationRuntimeState(sessionId);
    try {
      await retireReader();
      if (revision !== observedRevision || sessionGeneration === null) return;
      reader = createArtifactReader(sessionId);
      hasMore.value = true;
      loading.value = false;
      await loadPage();
    } catch (cause) {
      if (revision === observedRevision) error.value = cause.message;
    } finally {
      if (revision === observedRevision) loading.value = false;
    }
  }

  watch(
    [() => readContext().sessionId, () => readContext().sessionGeneration],
    () => {
      error.value = null;
      return restart();
    },
    { immediate: true, flush: "sync" },
  );

  return {
    isVisible: () => cards.value.length > 0 || error.value !== null,
    resolveProps: () => ({
      cards: cards.value,
      loading: loading.value,
      error: error.value,
      hasMore: hasMore.value,
      loadPage,
      restart,
    }),
    dispose() {
      revision += 1;
      return retireReader();
    },
  };
}
