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

const windowMs = TIME_THRESHOLDS.client.noteDeltaRevealWindowMs;
const pending = [];
let head = 0;
let frame = null;

function expireDeltas(now) {
  while (head < pending.length && pending[head].deadline <= now) head++;
  if (head && head * 2 >= pending.length) {
    pending.copyWithin(0, head);
    pending.length -= head;
    head = 0;
  }
}

function cancelFrame() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  head = 0;
  pending.length = 0;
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

function renderDelta(node, length) {
  const start = props.content.length - length;
  if (frame === null && length === (props.content.codePointAt(start) > 0xffff ? 2 : 1)) {
    return appendText(node, props.content.slice(start));
  }
  const arrived = performance.now();
  expireDeltas(arrived);
  pending.push({ length, deadline: arrived + windowMs });
  if (frame !== null) return;
  function paint() {
    const now = performance.now();
    const content = props.content;
    let remaining = 0;
    expireDeltas(now);
    for (let index = head; index < pending.length; index++) {
      const delta = pending[index];
      const ms = Math.min(windowMs, delta.deadline - now);
      remaining += delta.length * ms;
    }
    let end = content.length - Math.floor(remaining / windowMs);
    const visible = sealedLength + node.length;
    if (end > visible) {
      if (/[\uD800-\uDBFF]/.test(content.charAt(end - 1))) end++;
      appendText(node, content.slice(visible, end));
    }
    frame = null;
    if (end < content.length) frame = requestAnimationFrame(paint);
    else cancelFrame();
  }
  frame = requestAnimationFrame(paint);
}

const vNoteText = {
  mounted(element, { value }) {
    const node = element.appendChild(document.createTextNode(""));
    if (!props.streaming || !value) return appendText(node, value);
    const first = value.codePointAt(0) > 0xffff ? 2 : 1;
    appendText(node, value.slice(0, first));
    if (first < value.length) renderDelta(node, value.length - first);
  },
  updated(element, { value, oldValue }) {
    if (value === oldValue && (props.streaming || frame === null)) return;
    const node = element.lastChild;
    if (!value.startsWith(oldValue)) {
      cancelFrame();
      if (sealedLength) element.replaceChildren(node);
      sealedLength = 0;
      node.data = "";
      appendText(node, value);
    } else if (props.streaming) {
      renderDelta(node, value.length - oldValue.length);
    } else {
      cancelFrame();
      appendText(node, value.slice(sealedLength + node.length));
    }
  },
  beforeUnmount: cancelFrame,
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
