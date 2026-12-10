/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { CONNECTOR_TOOL_SCHEMA as enConnectors } from "./en-US/tool-schema/connectors.js";
import { CONNECTOR_TOOL_SCHEMA as zhConnectors } from "./zh-CN/tool-schema/connectors.js";
import { FILE_TOOL_SCHEMA as enFiles } from "./en-US/tool-schema/files.js";
import { FILE_TOOL_SCHEMA as zhFiles } from "./zh-CN/tool-schema/files.js";
import { TASK_ORCHESTRATION_TOOL_SCHEMA as enTasks } from "./en-US/tool-schema/task-orchestration.js";
import { TASK_ORCHESTRATION_TOOL_SCHEMA as zhTasks } from "./zh-CN/tool-schema/task-orchestration.js";
import { INVOCATION_TOOL_SCHEMA as enInvocation } from "./en-US/tool-schema/invocation.js";
import { INVOCATION_TOOL_SCHEMA as zhInvocation } from "./zh-CN/tool-schema/invocation.js";
import { ASSISTANCE_TOOL_SCHEMA as enAssistance } from "./en-US/tool-schema/assistance.js";
import { ASSISTANCE_TOOL_SCHEMA as zhAssistance } from "./zh-CN/tool-schema/assistance.js";

const schemaGroups = [
  [enConnectors, zhConnectors],
  [enFiles, zhFiles],
  [enTasks, zhTasks],
  [enInvocation, zhInvocation],
  [enAssistance, zhAssistance],
];

export const EN_US_TOOL_SCHEMA = {};
export const ZH_CN_TOOL_SCHEMA = {};
for (const [enSchema, zhSchema] of schemaGroups) {
  Object.assign(EN_US_TOOL_SCHEMA, enSchema);
  Object.assign(ZH_CN_TOOL_SCHEMA, zhSchema);
}
