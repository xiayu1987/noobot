<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, onMounted, ref, watch } from "vue";

const props = defineProps({
  width: { type: Number, required: true },
  height: { type: Number, required: true },
  segments: { type: Array, required: true },
});

const canvasRef = ref(null);

const canvasStyle = computed(() => ({
  width: `${props.width}px`,
  height: `${props.height}px`,
}));

function draw() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const { width, height, segments } = props;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return;
  const canvasStyles = getComputedStyle(canvas);
  const edgeColor = canvasStyles.getPropertyValue("--workflow-edge-color").trim();
  const edgeHighlightedColor = canvasStyles
    .getPropertyValue("--workflow-edge-highlighted-color")
    .trim();
  const arrowColor = canvasStyles.getPropertyValue("--workflow-arrow-color").trim();
  const arrowHighlightedColor = canvasStyles
    .getPropertyValue("--workflow-arrow-highlighted-color")
    .trim();
  context.clearRect(0, 0, width, height);
  if (!segments.length) return;
  context.save();
  context.lineWidth = 2;
  for (const segment of segments) {
    const { fromX, fromY, toX, toY, highlighted, busX } = segment;
    const hasBusX = busX !== undefined;
    const dx = toX - fromX;
    const dy = toY - fromY;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    context.strokeStyle = highlighted ? edgeHighlightedColor : edgeColor;
    context.lineJoin = "round";
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(fromX, fromY);
    if (hasBusX) {
      context.lineTo(busX, fromY);
      context.lineTo(busX, toY);
      context.lineTo(toX, toY);
    } else if (horizontal) {
      const midX = fromX + dx * 0.5;
      context.bezierCurveTo(midX, fromY, midX, toY, toX, toY);
    } else {
      const midY = fromY + dy * 0.45;
      context.bezierCurveTo(fromX, midY, toX, midY, toX, toY);
    }
    context.stroke();

    const angle = hasBusX ? Math.atan2(0, toX - busX) : Math.atan2(dy, dx);
    const arrowLength = 8;
    const arrowWidth = 5;
    const tipX = toX;
    const tipY = toY;
    const leftX = tipX - arrowLength * Math.cos(angle) + arrowWidth * Math.sin(angle);
    const leftY = tipY - arrowLength * Math.sin(angle) - arrowWidth * Math.cos(angle);
    const rightX = tipX - arrowLength * Math.cos(angle) - arrowWidth * Math.sin(angle);
    const rightY = tipY - arrowLength * Math.sin(angle) + arrowWidth * Math.cos(angle);
    context.beginPath();
    context.moveTo(tipX, tipY);
    context.lineTo(leftX, leftY);
    context.lineTo(rightX, rightY);
    context.closePath();
    context.fillStyle = highlighted ? arrowHighlightedColor : arrowColor;
    context.fill();
  }
  context.restore();
}

onMounted(draw);

watch([() => props.width, () => props.height, () => props.segments], draw, { flush: "post" });
</script>

<template>
  <canvas ref="canvasRef" class="workflow-canvas" :style="canvasStyle" />
</template>

<style scoped>
.workflow-canvas {
  --workflow-edge-color: color-mix(in srgb, var(--noobot-accent) 38%, transparent);
  --workflow-edge-highlighted-color: color-mix(in srgb, var(--noobot-accent) 90%, transparent);
  --workflow-arrow-color: color-mix(in srgb, var(--noobot-accent) 62%, transparent);
  --workflow-arrow-highlighted-color: color-mix(in srgb, var(--noobot-accent) 95%, transparent);
  display: block;
}
</style>
