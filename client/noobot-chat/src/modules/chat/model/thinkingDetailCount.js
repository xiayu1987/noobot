/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function selectLatestThinkingDetailFacts(...sources) {
  let latest;
  for (const source of sources) {
    if (source?.thinkingDetailGeneration === undefined) continue;
    if (latest === undefined || source.thinkingDetailGeneration > latest.thinkingDetailGeneration)
      latest = source;
  }
  if (latest === undefined) return {};
  const { thinkingDetailCount, thinkingDetailGeneration } = latest;
  return { thinkingDetailCount, thinkingDetailGeneration };
}

export function selectThinkingDetailCount(messageItem) {
  return messageItem?.thinkingDetailCount;
}

export function formatThinkingDetailLabel(translate, count) {
  return count > 0
    ? translate("message.thinkingDetailsCount", { count })
    : translate("message.thinkingDetails");
}
