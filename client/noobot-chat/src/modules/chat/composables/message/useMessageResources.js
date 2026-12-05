/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, shallowRef, watch, onWatcherCleanup } from "vue";
import { resolveMessageViewKey } from "@noobot/event-protocol/message-event";
import { buildAttachmentRefIndex } from "./attachmentInlineRefPlugin.js";
import { useMessageFiles } from "./useMessageFiles.js";
import {
  selectCompletedToolArtifacts,
  selectToolLinkSnapshots,
} from "../../runtime/engine/toolTimeline.js";
import { getMessageAttachments } from "../../model/messageModel.js";
import { mergeAttachments } from "../../model/dialogProcessChain.js";

function useScopedRead(sources, enabled, read) {
  const value = shallowRef(null);
  const error = shallowRef(null);
  const loading = shallowRef(false);
  let request = null;
  let epoch = 0;

  function load() {
    if (!enabled()) return Promise.resolve(null);
    if (value.value !== null) return Promise.resolve(value.value);
    if (request !== null) return request;
    const version = epoch;
    error.value = null;
    loading.value = true;
    request = (async () => {
      try {
        await Promise.resolve();
        if (epoch !== version) return null;
        const result = await read();
        if (epoch !== version) return null;
        value.value = result;
        return result;
      } catch (failure) {
        if (epoch !== version) return null;
        error.value = failure;
        return null;
      } finally {
        if (epoch === version) {
          loading.value = false;
          request = null;
        }
      }
    })();
    return request;
  }

  watch(
    [...sources, enabled],
    () => {
      value.value = null;
      error.value = null;
      loading.value = false;
      request = null;
      onWatcherCleanup(() => {
        epoch += 1;
      });
      if (enabled()) void load();
    },
    { immediate: true, flush: "sync" },
  );

  return { value, error, loading, load };
}

export function useMessageResources({ getMessage, getUserId, controller }) {
  const { displayedAttachments: eventAttachments } = useMessageFiles({
    getMessageItem: getMessage,
  });
  const retained = computed(
    () => Object.hasOwn(getMessage(), "contentReference") || getMessage().turnPlaceholder === true,
  );
  const published = computed(() => controller?.isPersistedMessage(getMessage()) === true);
  const owner = computed(() => controller?.getMessageSnapshot(getMessage()) ?? null);
  const messageKey = computed(() => resolveMessageViewKey(getMessage()));
  const needsRetainedTurn = () => retained.value && getMessage().role === "assistant";

  const turn = useScopedRead(
    [messageKey, owner, getUserId],
    () => needsRetainedTurn() && owner.value !== null,
    () => controller.readArtifacts(getMessage()),
  );
  const body = useScopedRead(
    [
      getMessage,
      getUserId,
      () => getMessage().content,
      () => getMessage().contentReference,
      () =>
        retained.value ? owner.value : controller?.getSessionGeneration(getMessage().sessionId),
    ],
    () =>
      published.value &&
      (!retained.value || (owner.value !== null && getMessage().contentState === "loaded")) &&
      (!needsRetainedTurn() || turn.value.value !== null),
    () => controller.readResources(getMessage(), getUserId()),
  );
  const artifacts = computed(() => {
    const retainedTurn = turn.value.value;
    const records = retainedTurn === null ? [] : retainedTurn.records;
    return {
      displayedAttachments:
        retainedTurn === null
          ? eventAttachments.value
          : mergeAttachments(records.flatMap(getMessageAttachments), eventAttachments.value),
      ...selectCompletedToolArtifacts(getMessage(), records),
    };
  });
  const live = computed(() => ({
    attachmentRefIndex: buildAttachmentRefIndex(artifacts.value.displayedAttachments, {
      userId: getUserId(),
    }),
    linkSnapshots: selectToolLinkSnapshots(getMessage(), 0),
    messageIndex: 0,
  }));
  const readingStage = computed(() =>
    needsRetainedTurn() && turn.value.value === null ? turn : body,
  );

  return {
    resources: computed(() => (published.value ? body.value.value : live.value)),
    artifacts,
    artifactStatus: computed(() =>
      controller === null ? getMessage().turnArtifactStatus : turn.value.value?.summary.status,
    ),
    loading: computed(() => readingStage.value.loading.value),
    error: computed(() => readingStage.value.error.value),
    retry: () => {
      const stage = readingStage.value;
      if (stage.error.value !== null) return stage.load();
    },
  };
}
