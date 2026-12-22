<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref, watch } from "vue";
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
function close() {
  selected.value = null;
}
useOverlayHistory(visible, close, { route: OVERLAY_ROUTE.BACKGROUND_TASK });
const tones = {
  running: "primary",
  succeeded: "success",
  overdue: "warning",
  failed: "danger",
  timed_out: "danger",
  reconciling: "warning",
};
const detail = ref(null);
const error = ref("");
const stopping = ref(false);
const identityFields = ["taskId", "turnScopeId"];
const timeFields = ["startedAt", "acceptedAt", "overdueAt", "settledAt"];
watch(current, async (task, ...watchArgs) => {
  const cleanup = watchArgs[1];
  detail.value = null;
  error.value = "";
  if (!task) return close();
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  try {
    const result = await props.directory.detail(task);
    if (!disposed) detail.value = result;
  } catch (cause) {
    if (!disposed) error.value = cause.message;
  }
});
async function terminate(task) {
  stopping.value = true;
  try {
    const result = await props.directory.detail(task, true);
    if (current.value === task) detail.value = result;
  } catch (cause) {
    if (current.value === task) error.value = cause.message;
  } finally {
    stopping.value = false;
  }
}
</script>
<template>
  <div class="task-list">
    <div v-for="task in tasks" :key="task.taskId" class="task-item noobot-flat-card">
      <button
        type="button"
        class="task-open"
        aria-haspopup="dialog"
        @click="selected = current === task ? null : task.taskId"
      >
        <ElIcon class="task-icon"><Cpu /></ElIcon>
        <span class="task-label"
          ><strong :title="task.toolName">{{ task.toolName }}</strong
          ><small>{{ task.taskId.slice(0, 8) }}</small></span
        >
        <ElTag round size="small" :type="tones[task.status] ?? 'info'">{{
          translate(`message.taskStates.${task.status}`)
        }}</ElTag>
        <ElIcon><ArrowRight /></ElIcon>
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
      <BaseDrawerSection :title="current.toolName">
        <template #actions
          ><ElTag round :type="tones[current.status] ?? 'info'">{{
            translate(`message.taskStates.${current.status}`)
          }}</ElTag></template
        >
        <div v-if="error" role="alert">{{ error }}</div>
        <ElSkeleton v-else-if="!detail" animated :rows="4" />
        <dl v-else class="task-fields">
          <template v-for="field in identityFields" :key="field">
            <dt>{{ translate(`message.taskDetails.${field}`) }}</dt>
            <dd>{{ detail[field] }}</dd>
          </template>
          <template v-for="field in timeFields" :key="field">
            <template v-if="detail[field] != null">
              <dt>{{ translate(`message.taskDetails.${field}`) }}</dt>
              <dd>{{ new Date(detail[field]).toLocaleString() }}</dd>
            </template>
          </template>
        </dl>
      </BaseDrawerSection>
      <BaseDrawerSection
        v-if="detail?.result != null"
        :title="translate('message.taskDetails.result')"
      >
        <pre class="task-result">{{ JSON.stringify(detail.result, null, 2) }}</pre>
      </BaseDrawerSection>
    </div>
    <template v-if="manage && ['running', 'overdue'].includes(current.status)" #footer>
      <ElPopconfirm :title="translate('message.stopTaskConfirm')" @confirm="terminate(current)">
        <template #reference
          ><ElButton plain type="danger" :loading="stopping">{{
            translate("message.stopTask")
          }}</ElButton></template
        >
      </ElPopconfirm>
    </template>
  </SideDrawer>
</template>
<style scoped>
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
