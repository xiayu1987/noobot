/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isObjectLike } from "@noobot/shared/value";
export function updateDrawerModelVisibility({ drawer, value }) {
  const nextVisible = Boolean(value);
  const model = drawer?.model;
  if (!isObjectLike(model) || !("value" in model)) {
    return { changed: false, closed: false };
  }
  if (model.value === nextVisible) return { changed: false, closed: false };
  model.value = nextVisible;
  return { changed: true, closed: !nextVisible };
}

export function buildCancelledInteractionPayload() {
  return {
    confirmed: false,
    cancelled: true,
    response: "cancelled",
  };
}

export async function submitInteractionConfirm({
  payload,
  submitInteractionResponse,
  notify,
  translate,
}) {
  try {
    await submitInteractionResponse(payload);
  } catch (error) {
    notify({
      type: "error",
      message: error.message || translate("common.interactionSubmitFailed"),
    });
  }
}

export async function submitInteractionCancel({ submitInteractionResponse, notify, translate }) {
  try {
    await submitInteractionResponse(buildCancelledInteractionPayload());
  } catch (error) {
    notify({
      type: "error",
      message: error.message || translate("common.interactionCancelFailed"),
    });
  }
}

export function shouldOpenOpenVSCodeInCurrentTab({ isMobile, userAgent }) {
  return isMobile || /Android/i.test(userAgent);
}
