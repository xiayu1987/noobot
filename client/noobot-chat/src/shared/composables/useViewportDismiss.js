/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { onBeforeUnmount, onMounted } from "vue";

const dismissHandlers = new Set();

function dismissOverlays() {
  for (const dismiss of dismissHandlers) dismiss();
}

export function useViewportDismiss(dismiss) {
  onMounted(() => {
    if (!dismissHandlers.size) window.addEventListener("resize", dismissOverlays);
    dismissHandlers.add(dismiss);
  });
  onBeforeUnmount(() => {
    dismissHandlers.delete(dismiss);
    if (!dismissHandlers.size) window.removeEventListener("resize", dismissOverlays);
  });
}
