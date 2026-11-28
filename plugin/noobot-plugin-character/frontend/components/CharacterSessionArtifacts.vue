<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref } from "vue";
import { useVirtualizer } from "@tanstack/vue-virtual";
import CharacterAnimationCard from "./CharacterAnimationCard.vue";
import { animationRuntimeState } from "../runtime/animationState.js";

const props = defineProps({
  sessionId: { type: String, default: "" },
  panelResizing: { type: Boolean, default: false },
  panelResizeRevision: { type: Number, default: 0 },
});
const viewport = ref(null);
const cards = computed(() =>
  animationRuntimeState.sessionId === props.sessionId ? animationRuntimeState.cards : [],
);
const virtualizer = useVirtualizer(
  computed(() => ({
    count: cards.value.length,
    getScrollElement: () => viewport.value,
    getItemKey: (index) => cards.value[index].animationId,
    estimateSize: () => 300,
    overscan: 1,
  })),
);
const rows = computed(() => virtualizer.value.getVirtualItems());
const totalHeight = computed(() => virtualizer.value.getTotalSize());
function measureRow(element) {
  if (element) virtualizer.value.measureElement(element);
}
</script>

<template>
  <section ref="viewport" class="character-session-artifacts" tabindex="0">
    <div class="character-session-artifacts__space" :style="{ height: `${totalHeight}px` }">
      <div
        v-for="row in rows"
        :key="row.key"
        :ref="measureRow"
        :data-index="row.index"
        class="character-session-artifacts__row"
        :style="{ transform: `translateY(${row.start}px)` }"
      >
        <CharacterAnimationCard
          :card="cards[row.index]"
          :suspend-resize="props.panelResizing"
          :resize-revision="props.panelResizeRevision"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.character-session-artifacts {
  min-width: 0;
  min-height: 0;
  flex: 1 1 300px;
  overflow: auto;
  overflow-anchor: none;
}

.character-session-artifacts__space {
  position: relative;
  width: 100%;
}

.character-session-artifacts__row {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  padding-bottom: var(--noobot-space-sm);
}
</style>
