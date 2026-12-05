<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref } from "vue";
import { useVirtualizer } from "@tanstack/vue-virtual";
import { ElButton } from "element-plus";
import { BaseMessageErrorAlert } from "noobot-chat/plugin-api/ui";
import CharacterAnimationCard from "./CharacterAnimationCard.vue";
import { useCharacterLocale } from "../i18n/index.js";

const props = defineProps({
  cards: { type: Array, required: true },
  loading: { type: Boolean, required: true },
  error: { type: [String, null], required: true },
  hasMore: { type: Boolean, required: true },
  loadPage: { type: Function, required: true },
  restart: { type: Function, required: true },
  panelResizing: { type: Boolean, default: false },
  panelResizeRevision: { type: Number, default: 0 },
});
const { translate } = useCharacterLocale();
const viewport = ref(null);
const virtualizer = useVirtualizer(
  computed(() => ({
    count: props.cards.length,
    getScrollElement: () => viewport.value,
    getItemKey: (index) => props.cards[index].animationId,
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
    <div v-if="error !== null || hasMore" class="character-session-artifacts__status">
      <template v-if="error !== null">
        <BaseMessageErrorAlert :error="error" />
        <ElButton
          class="noobot-action-btn noobot-flat-soft-btn noobot-wrap-button"
          :loading="loading"
          @click="restart"
        >
          {{ translate("character.retryArtifacts") }}
        </ElButton>
      </template>
      <ElButton
        v-else-if="hasMore"
        class="noobot-action-btn noobot-flat-soft-btn noobot-wrap-button"
        :loading="loading"
        @click="loadPage"
      >
        {{ translate(loading ? "character.loadingSample" : "character.loadMoreArtifacts") }}
      </ElButton>
    </div>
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

.character-session-artifacts__status {
  display: grid;
  justify-items: start;
  min-width: 0;
  padding: var(--noobot-space-sm);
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
