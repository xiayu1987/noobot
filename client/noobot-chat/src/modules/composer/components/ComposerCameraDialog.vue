<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import ModalDialog from "@noobot/client-shared/ui/modal-dialog";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import { useOverlayHistory } from "../../../shared/composables/useOverlayHistory.js";

const visible = defineModel({ type: Boolean, default: false });
useOverlayHistory(visible, () => (visible.value = false));

const emit = defineEmits([
  "camera-capture-change",
  "stop-camera-preview",
  "capture-photo-from-camera",
]);

const cameraInputRef = defineModel("cameraInputRef");
const cameraVideoRef = defineModel("cameraVideoRef");
const { translate } = useLocale();
</script>

<template>
  <input
    ref="cameraInputRef"
    type="file"
    accept="image/*"
    capture="environment"
    class="hidden-camera-input"
    @change="emit('camera-capture-change', $event)"
  />

  <ModalDialog
    v-model="visible"
    :title="translate('composer.cameraDialogTitle')"
    @closed="emit('stop-camera-preview')"
  >
    <div class="camera-preview-wrap">
      <video ref="cameraVideoRef" class="camera-preview" autoplay playsinline muted />
    </div>
    <template #footer>
      <el-button @click="emit('stop-camera-preview')">
        {{ translate("common.cancel") }}
      </el-button>
      <el-button type="primary" @click="emit('capture-photo-from-camera')">
        {{ translate("composer.capturePhoto") }}
      </el-button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.hidden-camera-input {
  display: none;
}

.camera-preview-wrap {
  width: 100%;
  border: 1px solid var(--noobot-panel-border);
  border-radius: var(--noobot-radius-sm);
  overflow: hidden;
  background: var(--noobot-preview-media-bg);
}

.camera-preview {
  width: 100%;
  display: block;
  max-height: calc(100vh - 150px);
  object-fit: cover;
}
</style>
