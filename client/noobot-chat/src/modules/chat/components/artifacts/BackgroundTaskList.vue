<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref, watch, nextTick, onWatcherCleanup } from "vue";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { ElButton, ElPopconfirm, ElTag, ElIcon, ElSkeleton } from "element-plus";
import { ArrowRight, Cpu } from "@element-plus/icons-vue";
import SideDrawer from "@noobot/client-shared/ui/side-drawer";
import BaseDrawerSection from "../../../../shared/ui/BaseDrawerSection.vue";
import {
  OVERLAY_ROUTE,
  useOverlayHistory,
} from "../../../../shared/composables/useOverlayHistory.js";
import { useLocale } from "../../../../shared/i18n/useLocale.js";
const props = defineProps({
  tasks: { type: Array, required: true },
  directory: { type: Object, required: true },
  manage: Boolean,
});
const { translate } = useLocale();
const selected = ref(null);
const current = computed(() => props.tasks.find((item) => item.taskId === selected.value));

const visible = computed(() => Boolean(current.value));
const detail = ref(null);
const error = ref("");
const busy = ref("");
const hidden = ref(false);
const autoScroll = ref(true);
const log = ref();
const now = ref(Date.now());
const name = (key) => translate("message.taskDetails." + key);
const label = (key) => translate("message.taskStates." + key);
const shown = computed(() => props.tasks.filter((task) => Boolean(task.hidden) === hidden.value));
const running = computed(() => props.tasks.filter((task) => task.status === "running").length);
const abnormal = computed(
  () =>
    props.tasks.filter(
      (task) =>
        task.status === "failed" ||
        task.status === "unknown" ||
        task.health === "overdue" ||
        task.operation === "stop_failed",
    ).length,
);
const info = computed(() => {
  const task = current.value;
  const loaded = detail.value;
  if (!task || loaded?.taskId !== task.taskId) return task;
  return (task.revision ?? 0) > (loaded.revision ?? 0) ? { ...loaded, ...task } : loaded;
});
const logText = computed(() => {
  const source = info.value?.output;
  return [source?.stdout, source?.stderr].filter(Boolean).join("\n");
});
const times = [
  "startedAt",
  "acceptedAt",
  "overdueAt",
  "settledAt",
  "checkedAt",
  "lastOutputAt",
  "progressAt",
  "deadlineAt",
];
const ids = [
  "taskId",
  "sessionId",
  "turnScopeId",
  "dialogProcessId",
  "toolCallId",
  "operationId",
  "toolName",
];
const controls = computed(() =>
  props.manage ? (info.value?.availableActions ?? []).filter((item) => item !== "view_output") : [],
);
watch(
  () => running.value > 0,
  (active) => {
    if (!active) return;
    now.value = Date.now();
    const timer = setInterval(() => {
      now.value = Date.now();
    }, TIME_THRESHOLDS.client.taskElapsedRefreshIntervalMs);
    onWatcherCleanup(() => clearInterval(timer));
  },
  { immediate: true },
);
function close() {
  selected.value = null;
}
useOverlayHistory(visible, close, { route: OVERLAY_ROUTE.BACKGROUND_TASK });
function title(task) {
  return (
    props.directory.describe(task) ||
    name(task.toolName === "execute_native_script" ? "native" : "script")
  );
}
function states(task) {
  return [
    task.operation !== "idle" && task.operation,
    task.status,
    task.health !== "healthy" && task.health !== "unknown" && task.health,
  ]
    .filter(Boolean)
    .map(label)
    .join(" · ");
}
function tone(task) {
  if (["stop_failed", "reconcile_failed"].includes(task.operation) || task.status === "failed")
    return "danger";
  if (task.health === "overdue" || task.status === "unknown") return "warning";
  if (task.status === "succeeded") return "success";
  return task.status === "running" ? "primary" : "info";
}
function duration(task) {
  const end = task.settledAt === null ? now.value : task.settledAt;
  const seconds = Math.max(0, Math.floor((end - task.startedAt) / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
function date(time) {
  return new Date(time).toLocaleString();
}
function actionLabel(action) {
  return action === "stop" ? translate("message.stopTask") : name(action);
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (cause) {
    error.value = cause.message;
  }
}
watch([logText, autoScroll], async () => {
  await nextTick();
  if (autoScroll.value && log.value) log.value.scrollTop = log.value.scrollHeight;
});
watch(current, async (task, prior, cleanup) => {
  if (task?.taskId !== prior?.taskId) {
    detail.value = null;
    error.value = "";
    busy.value = "";
  }
  if (!task) return close();
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  try {
    const result = await props.directory.detail(task);
    if (!disposed && (result?.revision ?? 0) >= (detail.value?.revision ?? 0)) {
      detail.value = result;
      error.value = "";
    }
  } catch (cause) {
    if (!disposed) error.value = cause.message;
  }
});
async function act(action) {
  const task = current.value;
  if (!task || busy.value || !controls.value.includes(action)) return;
  busy.value = action;
  error.value = "";
  try {
    const result = await props.directory.detail(
      task,
      ["stop", "retry_stop"].includes(action) ? true : action,
    );
    if (
      current.value?.taskId !== task.taskId ||
      (result.revision ?? 0) < (detail.value?.revision ?? 0)
    )
      return;
    detail.value = result;
    if (["hide", "restore", "archive"].includes(action)) close();
  } catch (cause) {
    if (current.value?.taskId === task.taskId) error.value = cause.message;
  } finally {
    if (current.value?.taskId === task.taskId) busy.value = "";
  }
}
</script>
<template>
  <div class="task-list">
    <div v-if="manage" class="task-counts">
      <span>{{ name("active") }} {{ running }} · {{ name("abnormal") }} {{ abnormal }}</span>
      <ElButton
        v-if="hidden || tasks.some((task) => task.hidden)"
        text
        size="small"
        @click="hidden = !hidden"
        >{{ name(hidden ? "back" : "archived") }}</ElButton
      >
    </div>
    <div v-for="task in shown" :key="task.taskId" class="task-item noobot-flat-card">
      <button
        type="button"
        class="task-open"
        :data-task-id="task.taskId"
        aria-haspopup="dialog"
        @click="selected = current === task ? null : task.taskId"
      >
        <ElIcon class="task-icon"><Cpu /></ElIcon>
        <span class="task-label">
          <strong>{{ title(task) }}</strong>
          <span class="task-status"
            ><ElTag round size="small" :type="tone(task)">{{ states(task) }}</ElTag>
            <small>{{ duration(task) }}</small></span
          >
          <small v-if="task.checkedAt">{{ name("checkedAt") }} {{ date(task.checkedAt) }}</small>
          <small v-if="task.latestOutput" class="task-line">{{ task.latestOutput }}</small>
          <template v-if="task.progress"
            ><progress :value="task.progress.completed" :max="task.progress.total" /><small
              >{{ task.progress.label }} {{ task.progress.completed }} /
              {{ task.progress.total }}</small
            ></template
          > </span
        ><ElIcon><ArrowRight /></ElIcon>
      </button>
    </div>
  </div>
  <SideDrawer
    v-if="current"
    :model-value="visible"
    :title="translate('message.backgroundTasks')"
    destroy-on-close
    @update:model-value="!$event && close()"
  >
    <div class="noobot-side-drawer__content task-content">
      <BaseDrawerSection :title="title(current)">
        <p>
          <ElTag round :type="tone(info)">{{ states(info) }}</ElTag> {{ duration(info) }}
        </p>
        <p v-if="info.reason" role="status">{{ name(info.reason) }}</p>
        <p v-if="error" role="alert">{{ error }}</p>
        <ElSkeleton v-if="!detail && !error" animated :rows="3" />
        <dl v-if="detail" class="task-fields">
          <template v-if="detail.purpose"
            ><dt>{{ name("purpose") }}</dt>
            <dd>{{ detail.purpose }}</dd></template
          >
          <dt>{{ name("toolName") }}</dt>
          <dd>{{ name(detail.toolName === "execute_native_script" ? "native" : "script") }}</dd>
          <template v-for="field in ['environment', 'cwd']" :key="field"
            ><template v-if="detail.execution?.[field]"
              ><dt>{{ name(field) }}</dt>
              <dd>{{ detail.execution[field] }}</dd></template
            ></template
          >
          <template v-for="field in times" :key="field"
            ><template v-if="detail[field] != null"
              ><dt>{{ name(field) }}</dt>
              <dd>{{ date(detail[field]) }}</dd></template
            ></template
          >
        </dl>
      </BaseDrawerSection>
      <template v-if="detail">
        <BaseDrawerSection :title="name('command')">
          <template v-if="detail.content" #actions
            ><ElButton text size="small" @click="copy(detail.content)">{{
              translate("message.copyText")
            }}</ElButton></template
          >
          <details v-if="detail.content">
            <summary>{{ name("expand") }}</summary>
            <pre class="task-result">{{ detail.content }}</pre>
          </details>
          <p v-else>{{ name("noOperation") }}</p>
        </BaseDrawerSection>
        <BaseDrawerSection :title="name('output')">
          <template v-if="logText" #actions
            ><ElButton text size="small" @click="copy(logText)">{{
              translate("message.copyText")
            }}</ElButton></template
          >
          <p v-if="detail.progress">
            {{ detail.progress.label }} {{ detail.progress.completed }} /
            {{ detail.progress.total }}
            <span v-if="detail.progress.passed != null"
              >{{ name("passed") }} {{ detail.progress.passed }}</span
            >
            <span v-if="detail.progress.failed != null"
              >{{ label("failed") }} {{ detail.progress.failed }}</span
            >
          </p>
          <template v-if="logText"
            ><label><input v-model="autoScroll" type="checkbox" />{{ name("scroll") }}</label>
            <pre ref="log" class="task-result task-log">{{ logText }}</pre>
          </template>
          <p v-else>{{ name("empty") }}</p>
        </BaseDrawerSection>
        <BaseDrawerSection :title="name('timeline')">
          <ol class="task-history">
            <li v-for="change in detail.changes" :key="change.revision">
              <small>{{ date(change.occurredAt) }}</small><br />{{
                change.displayOnly ? name(change.hidden ? "archived" : "restore") : states(change)
              }}<span v-if="change.force && change.operation === 'stopping'">
                · {{ name("force_stop") }}</span
              >
              <div v-if="change.reason">{{ name(change.reason) }}</div>
            </li>
          </ol>
        </BaseDrawerSection>
        <BaseDrawerSection v-if="detail.result != null" :title="name('result')">
          <pre class="task-result task-final">{{ JSON.stringify(detail.result, null, 2) }}</pre>
        </BaseDrawerSection>
        <details class="task-technical">
          <summary>{{ name("technical") }}</summary>
          <dl class="task-fields">
            <template v-for="field in ids" :key="field"
              ><template v-if="detail[field]"
                ><dt>{{ name(field) }}</dt>
                <dd>{{ detail[field] }}</dd></template
              ></template
            >
          </dl>
          <pre class="task-result">{{
            JSON.stringify({ execution: detail.execution, changes: detail.changes }, null, 2)
          }}</pre>
        </details>
      </template>
    </div>
    <template v-if="controls.length" #footer>
      <div class="task-actions">
        <template v-for="action in controls" :key="action">
          <ElPopconfirm
            v-if="['stop', 'force_stop', 'retry_stop'].includes(action)"
            :title="
              action === 'force_stop' ? name('confirmForce') : translate('message.stopTaskConfirm')
            "
            @confirm="act(action)"
          >
            <template #reference
              ><ElButton plain type="danger" :disabled="Boolean(busy)" :loading="busy === action">{{
                actionLabel(action)
              }}</ElButton></template
            >
          </ElPopconfirm>
          <ElButton
            v-else
            plain
            :disabled="Boolean(busy)"
            :loading="busy === action"
            @click="act(action)"
            >{{ actionLabel(action) }}</ElButton
          >
        </template>
      </div>
    </template>
  </SideDrawer>
</template>
<style scoped>
.task-actions,
.task-counts,
.task-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--noobot-space-sm);
}
.task-counts {
  justify-content: space-between;
  font-size: var(--noobot-font-size-sm);
  color: var(--noobot-text-secondary);
}
.task-line {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--noobot-font-mono);
}
.task-history {
  padding-inline-start: var(--noobot-space-lg);
  margin: 0;
}
.task-history li {
  padding-block: var(--noobot-space-xs);
}
.task-history small {
  color: var(--noobot-text-secondary);
}
.task-content summary {
  cursor: pointer;
  padding-block: var(--noobot-space-sm);
}
.task-log,
.task-final {
  max-height: 36vh;
  overflow: auto;
}
.task-label progress {
  width: 100%;
  accent-color: var(--noobot-text-accent);
}
.task-technical {
  overflow-wrap: anywhere;
}

.task-list,
.task-label,
.task-fields {
  display: grid;
  min-width: 0;
  gap: var(--noobot-space-sm);
}
.task-list {
  width: 100%;
  grid-template-columns: minmax(0, 1fr);
}
.task-item {
  padding: 0;
}
.task-open {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--noobot-space-sm);
  padding: var(--noobot-space-md);
  cursor: pointer;
  text-align: start;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: inherit;
}
.task-open:is(:hover, :focus-visible),
.task-icon {
  color: var(--noobot-text-accent);
}
.task-label {
  flex: 1;
  gap: var(--noobot-space-xs);
}
.task-label strong {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.task-label small,
.task-fields dt {
  color: var(--noobot-text-secondary);
}
.task-content > section {
  flex: none;
}
.task-fields {
  grid-template-columns: fit-content(35%) minmax(0, 1fr);
  column-gap: var(--noobot-space-lg);
  line-height: var(--noobot-line-height-comfortable);
  font-variant-numeric: tabular-nums;
  margin: 0;
  overflow-wrap: anywhere;
}
.task-fields dd,
.task-result {
  margin: 0;
}
.task-result {
  padding: var(--noobot-space-md);
  border: 1px solid var(--noobot-border-weak);
  border-radius: var(--noobot-radius-sm);
  background: var(--noobot-surface-soft);
  color: var(--noobot-text-main);
  font-family: var(--noobot-font-mono);
  font-size: var(--noobot-font-size-sm);
  line-height: var(--noobot-line-height-comfortable);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@container (max-width: 480px) {
  .task-fields {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--noobot-space-xs);
  }
  .task-fields dt:not(:first-child) {
    margin-top: var(--noobot-space-sm);
  }
}
</style>
