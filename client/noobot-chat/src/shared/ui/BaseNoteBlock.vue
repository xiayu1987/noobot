<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

const props = defineProps({
  streaming: Boolean,
  title: { type: String, default: "" },
  content: { type: String, default: "" },
});

const { notePrebufferMaxMs, notePlaybackHorizonMs } = TIME_THRESHOLDS.client;
const prebufferUnits = 12;
let waiting = null;
let frame = null;

function stopPlayback() {
  clearTimeout(waiting);
  waiting = null;
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
}

const blockSize = 1024;
const tailLimit = 4 * blockSize;
let sealedLength = 0;
function appendText(node, delta) {
  let start = 0;
  while (node.length + delta.length - start >= blockSize) {
    const limit = start + tailLimit - node.length;
    const search = start + Math.max(0, blockSize - node.length - 1);
    const newline = delta.slice(search, limit).indexOf("\n");
    if (newline < 0 && delta.length < limit) break;
    let end = newline < 0 ? limit : search + newline + 1;
    if (/[\uD800-\uDBFF]/.test(delta.charAt(end - 1))) end--;
    const chunk = node.data + delta.slice(start, end);
    const previous = node.previousSibling;
    const midLine = previous instanceof Text && !previous.data.endsWith("\n");
    if (newline < 0 || midLine) node.before(chunk);
    else {
      const block = document.createElement("span");
      block.textContent = chunk;
      node.before(block);
    }
    sealedLength += chunk.length;
    node.data = "";
    start = end;
  }
  if (start < delta.length) node.appendData(delta.slice(start));
}

function completeCodePoint(text, end) {
  return text.codePointAt(end - 1) > 0xffff ? end + 1 : end;
}

function startPlayback(node) {
  clearTimeout(waiting);
  waiting = null;
  let last = performance.now();
  let revealCredit = 1;
  function paint() {
    const now = performance.now();
    const content = props.content;
    const visible = sealedLength + node.length;
    const backlog = content.length - visible;
    const elapsed = Math.min(now - last, notePlaybackHorizonMs / 8);
    last = now;
    revealCredit += (elapsed * Math.max(prebufferUnits / 2, backlog)) / notePlaybackHorizonMs;
    let end = visible + Math.min(backlog, Math.floor(revealCredit));
    if (end > visible) {
      end = completeCodePoint(content, end);
      appendText(node, content.slice(visible, end));
      revealCredit -= end - visible;
    }
    frame = end < content.length ? requestAnimationFrame(paint) : null;
  }
  frame = requestAnimationFrame(paint);
}

function syncText(element, { value, oldValue }) {
  const node = element.lastChild;
  let visible = sealedLength + node.length;
  if (visible && value !== oldValue && !value.startsWith(oldValue.slice(0, visible))) {
    if (sealedLength) element.replaceChildren(node);
    sealedLength = 0;
    node.data = "";
    const revisedCursor = Math.min(visible, value.length);
    visible = props.streaming ? completeCodePoint(value, revisedCursor) : 0;
    if (visible) appendText(node, value.slice(0, visible));
  }
  const backlog = value.length - visible;
  if (!props.streaming || !backlog) {
    stopPlayback();
    return appendText(node, value.slice(visible));
  }
  if (frame !== null) return;
  if (visible > 0 || backlog >= prebufferUnits) startPlayback(node);
  else if (waiting === null) waiting = setTimeout(() => startPlayback(node), notePrebufferMaxMs);
}

const vNoteText = {
  mounted(element, binding) {
    element.appendChild(document.createTextNode(""));
    syncText(element, binding);
  },
  updated: syncText,
  beforeUnmount: stopPlayback,
};
</script>

<template>
  <div class="base-note-block">
    <div v-if="title" class="base-note-block__title">{{ title }}</div>
    <pre v-note-text="content" class="base-note-block__content"></pre>
  </div>
</template>

<style scoped>
.base-note-block {
  border-left: 2px solid var(--noobot-thinking-tool-border);
  padding-left: var(--noobot-space-sm);
  margin-bottom: var(--noobot-space-sm);
}

.base-note-block__title {
  font-size: var(--noobot-msg-meta-font-size);
  color: var(--noobot-thinking-muted);
  margin-bottom: var(--noobot-space-2xs);
}

.base-note-block__content :deep(span) {
  display: inline-block;
  width: 100%;
  vertical-align: top;
}

.base-note-block__content {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--noobot-thinking-text);
  font: inherit;
  line-height: var(--noobot-line-height-comfortable);
}
</style>
