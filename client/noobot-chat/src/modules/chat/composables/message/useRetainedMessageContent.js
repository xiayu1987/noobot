/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, watch } from "vue";
import { ElMessage } from "element-plus";

export function useRetainedMessageContent(props) {
  const historySnapshotFailed = computed(() => {
    const controller = props.displayController;
    return (
      controller !== null && controller.getSnapshotFailure(props.messageItem.sessionId) !== null
    );
  });

  async function loadMessageContent() {
    try {
      const controller = props.displayController;
      if (controller === null) throw new Error("Display content reader is not available");
      await controller.readMessageContent(props.messageItem);
    } catch (error) {
      if (!historySnapshotFailed.value) ElMessage.error(error.message);
    }
  }

  watch(
    () => ({
      message: props.messageItem,
      contentReference: props.messageItem.contentReference,
      owner:
        props.messageItem.contentState === "unloaded" &&
        props.displayController?.getMessageSnapshot(props.messageItem),
    }),
    ({ owner }) => {
      if (owner) void loadMessageContent();
    },
    { immediate: true },
  );

  return { loadMessageContent, historySnapshotFailed };
}
