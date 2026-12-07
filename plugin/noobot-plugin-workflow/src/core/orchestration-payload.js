/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { text, isCanonicalText } from "@noobot/shared/value";

export function buildWorkflowOrchestrationPayload({
  workflowRunId,
  ctx,
  semanticText,
  semantic,
  semanticPreviewChars,
}) {
  if (!isCanonicalText(workflowRunId)) throw new TypeError("workflowRunId is required");
  if (!Number.isSafeInteger(semanticPreviewChars) || semanticPreviewChars < 1) {
    throw new TypeError("semanticPreviewChars must be a positive integer");
  }
  return {
    workflowRunId,
    runMeta: {
      sessionId: ctx.sessionId,
      dialogProcessId: ctx.dialogProcessId,
    },
    semantic,
    interaction: {
      semanticTextPreview: text(semanticText).slice(0, semanticPreviewChars),
    },
  };
}
