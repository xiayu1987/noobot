/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export function createLlmDeltaVisibilityFilter() {
  const openTags = ["<think>", "<thinking>"];
  const closeTags = ["</think>", "</thinking>"];
  const tags = [...openTags, ...closeTags];
  const state = {
    inThinkBlock: false,
    carryText: "",
  };

  const consume = (sourceText = "", { flush = false } = {}) => {
    let visibleText = "";
    let index = 0;
    state.carryText = "";
    while (index < sourceText.length) {
      const tagStart = sourceText.indexOf("<", index);
      const end = tagStart < 0 ? sourceText.length : tagStart;
      if (!state.inThinkBlock) visibleText += sourceText.slice(index, end);
      if (tagStart < 0) break;
      index = tagStart;
      const remainingText = sourceText.slice(index);
      const matchedTag = tags.find((tagText) => remainingText.startsWith(tagText));
      if (matchedTag) {
        state.inThinkBlock = openTags.includes(matchedTag);
        index += matchedTag.length;
        continue;
      }
      const possiblePartialTag = tags.some((tagText) => tagText.startsWith(remainingText));
      if (!flush && possiblePartialTag) {
        state.carryText = remainingText;
        break;
      }
      if (!state.inThinkBlock) visibleText += "<";
      index += 1;
    }
    return visibleText;
  };

  return {
    push(chunkText = "") {
      const inputChunk = String(chunkText || "");
      if (!inputChunk) return "";
      return consume(`${state.carryText}${inputChunk}`);
    },
    flush() {
      if (!state.carryText) return "";
      return consume(state.carryText, { flush: true });
    },
  };
}
