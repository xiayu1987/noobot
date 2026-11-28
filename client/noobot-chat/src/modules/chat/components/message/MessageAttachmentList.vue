<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref } from "vue";
import { useVirtualizer } from "@tanstack/vue-virtual";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";

const props = defineProps({
  items: { type: Array, required: true },
  getItemKey: { type: Function, required: true },
});
const viewport = ref(null);
const {
  attachmentListEstimatedRowHeightPx,
  attachmentListViewportHeightPx,
  attachmentListVirtualOverscan,
} = QUANTITY_THRESHOLDS.client;
const virtualizer = useVirtualizer(
  computed(() => ({
    count: props.items.length,
    getScrollElement: () => viewport.value,
    getItemKey: (index) => props.getItemKey(props.items[index]),
    estimateSize: () => attachmentListEstimatedRowHeightPx,
    initialRect: { height: attachmentListViewportHeightPx, width: 0 },
    overscan: attachmentListVirtualOverscan,
  })),
);
const rows = computed(() => virtualizer.value.getVirtualItems());
const totalHeight = computed(() => virtualizer.value.getTotalSize());
function measureRow(element) {
  if (element) virtualizer.value.measureElement(element);
}
</script>

<template>
  <div
    ref="viewport"
    class="message-attachment-list"
    :style="{ maxHeight: `${attachmentListViewportHeightPx}px` }"
    tabindex="0"
  >
    <div class="message-attachment-list__space" :style="{ height: `${totalHeight}px` }">
      <div
        v-for="row in rows"
        :key="row.key"
        :ref="measureRow"
        :data-index="row.index"
        class="message-attachment-list__row"
        :style="{ transform: `translateY(${row.start}px)` }"
      >
        <slot :item="items[row.index]" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.message-attachment-list {
  min-width: 0;
  overflow: auto;
  overflow-anchor: none;
}

.message-attachment-list__space {
  position: relative;
  width: 100%;
}

.message-attachment-list__row {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  padding-bottom: var(--noobot-space-3xs);
}
</style>
