<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useCharacterLocale } from "../i18n/index.js";

const ImportedCharacterViewer = defineAsyncComponent(() => import("./ImportedCharacterViewer.vue"));

const props = defineProps({
  card: { type: Object, required: true },
  suspendResize: { type: Boolean, default: false },
  resizeRevision: { type: Number, default: 0 },
});
const { translate } = useCharacterLocale();
const viewer = ref();
const host = ref();
const visible = ref(false);
const placeholderHeight = ref(null);
const renderContent = computed(() => visible.value === true || exporting.value === true);
let visibilityObserver;
const exportError = ref("");
const exporting = ref(false);
const assetIds = computed(() => [
  ...new Set(props.card.protocol.characters.map((character) => character.assetId)),
]);
const assets = computed(() =>
  assetIds.value
    .map((assetId) => props.card.assets.find((asset) => asset.assetId === assetId))
    .filter(Boolean),
);
const diagnostics = computed(() => props.card.diagnostics);
async function runExport(kind) {
  exportError.value = "";
  exporting.value = kind === "video";
  try {
    await viewer.value?.[kind === "video" ? "exportVideo" : "exportImage"]();
  } catch (error) {
    exportError.value = translate("character.exportFailed", {
      error: String(error?.message || error),
    });
  } finally {
    exporting.value = false;
  }
}

function replay() {
  viewer.value?.restartPlayback();
}
onMounted(() => {
  visibilityObserver = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting && visible.value) {
      placeholderHeight.value = host.value.getBoundingClientRect().height;
    }
    visible.value = entry.isIntersecting;
  });
  visibilityObserver.observe(host.value);
});
onBeforeUnmount(() => visibilityObserver?.disconnect());
</script>
<template>
  <article
    ref="host"
    class="character-animation-card"
    :data-animation-id="card.animationId"
    :style="
      !renderContent && placeholderHeight !== null
        ? { height: `${placeholderHeight}px`, boxSizing: 'border-box' }
        : {}
    "
  >
    <header v-if="renderContent">
      <div class="character-animation-card__title">
        <strong>{{ card.animationId }}</strong>
        <span>
          rev {{ card.revision }} ·
          {{ translate("character.characterCount", { count: assetIds.length }) }}
        </span>
      </div>
      <div class="character-animation-card__actions">
        <button type="button" :title="translate('character.replayAnimation')" @click="replay">
          {{ translate("character.replayAnimation") }}
        </button>
        <button
          type="button"
          :title="translate('character.exportImage')"
          @click="runExport('image')"
        >
          {{ translate("character.exportImage") }}
        </button>
        <button
          type="button"
          :title="translate('character.exportVideo')"
          :disabled="exporting"
          @click="runExport('video')"
        >
          {{
            exporting ? translate("character.exportingVideo") : translate("character.exportVideo")
          }}
        </button>
      </div>
    </header>
    <div v-if="renderContent && diagnostics !== null" class="character-animation-card__diagnostics">
      <div
        v-for="{ characterId } in card.protocol.characters"
        :key="characterId"
        class="character-animation-card__diagnostic-row"
      >
        <strong>{{ characterId }}</strong>
        <dl>
          <div>
            <dt>{{ translate("character.pathDistance") }}</dt>
            <dd>
              {{ diagnostics.characters[characterId].distance.toFixed(2) }} {{ diagnostics.units }}
            </dd>
          </div>
          <div>
            <dt>{{ translate("character.netDisplacement") }}</dt>
            <dd>
              {{ diagnostics.characters[characterId].displacement.toFixed(2) }}
              {{ diagnostics.units }}
            </dd>
          </div>
          <div>
            <dt>{{ translate("character.minClearance") }}</dt>
            <dd :class="{ 'is-warning': diagnostics.characters[characterId].minClearance < 0 }">
              {{ diagnostics.characters[characterId].minClearance?.toFixed(2) ?? "-" }}
              {{ diagnostics.units }}
            </dd>
          </div>
          <div>
            <dt>{{ translate("character.penetrations") }}</dt>
            <dd :class="{ 'is-warning': diagnostics.penetrationIntervals.length }">
              {{ diagnostics.penetrationIntervals.length }}
            </dd>
          </div>
        </dl>
      </div>
    </div>
    <p v-else-if="renderContent" class="character-animation-card__missing">
      {{ translate("character.animationDiagnosticsRequireUpgrade") }}
    </p>
    <p v-if="renderContent && exportError" class="character-animation-card__error">
      {{ exportError }}
    </p>
    <ImportedCharacterViewer
      v-if="renderContent && assets.length === assetIds.length"
      ref="viewer"
      :assets="assets"
      :protocol="card.protocol"
      :revision="card.revision"
      fill-container
      :suspend-resize="props.suspendResize"
      :resize-revision="props.resizeRevision"
    />
    <p
      v-if="renderContent && assets.length !== assetIds.length"
      class="character-animation-card__missing"
    >
      {{ translate("character.missingArtifactAssets") }}
    </p>
  </article>
</template>
<style scoped>
.character-animation-card {
  padding: var(--noobot-space-xs);
  border: 1px solid var(--noobot-panel-border);
  border-radius: var(--noobot-radius-md);
  background: var(--noobot-panel-bg);
  min-height: 300px;
  display: flex;
  flex-direction: column;
}
header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--noobot-space-xs);
  margin-bottom: var(--noobot-space-xs);
  color: var(--noobot-text-strong);
  font-size: var(--noobot-font-size-xs);
}
.character-animation-card__title {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-xs);
  min-width: 0;
}
.character-animation-card__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--noobot-space-xs);
  flex-wrap: wrap;
}
button {
  border: 1px solid var(--noobot-panel-border);
  border-radius: var(--noobot-radius-xs);
  background: var(--noobot-control-bg);
  color: var(--noobot-text-strong);
  cursor: pointer;
  font: inherit;
  font-size: var(--noobot-font-size-xs);
  padding: var(--noobot-space-2xs) var(--noobot-space-xs);
}
button:disabled {
  cursor: wait;
  opacity: 0.6;
}
.character-animation-card__error {
  margin: var(--noobot-space-2xs) 0;
  color: var(--noobot-preview-danger-text);
  font-size: var(--noobot-font-size-xs);
}
.character-animation-card__diagnostics {
  display: grid;
  gap: var(--noobot-space-xs);
  margin: 0 0 var(--noobot-space-xs);
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-xs);
}
.character-animation-card__diagnostic-row {
  min-width: 0;
  padding: var(--noobot-space-2xs) var(--noobot-space-xs);
  border: 1px solid var(--noobot-panel-border);
  border-radius: var(--noobot-radius-xs);
  background: var(--noobot-control-bg);
}
.character-animation-card__diagnostic-row > strong {
  display: block;
  margin-bottom: var(--noobot-space-2xs);
  color: var(--noobot-text-strong);
}
.character-animation-card__diagnostic-row dl {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--noobot-space-xs);
  margin: 0;
}
.character-animation-card__diagnostics dt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.character-animation-card__diagnostics dd {
  margin: var(--noobot-space-3xs) 0 0;
  color: var(--noobot-text-strong);
  font-variant-numeric: tabular-nums;
}
.character-animation-card__diagnostics dd.is-warning {
  color: var(--noobot-preview-danger-text);
}
@media (--noobot-narrow) {
  .character-animation-card__diagnostic-row dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
header strong {
  overflow: hidden;
  text-overflow: ellipsis;
}
header span,
.character-animation-card__missing {
  color: var(--noobot-text-secondary);
  white-space: nowrap;
}
</style>
