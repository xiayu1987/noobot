/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { READ_FILE_MANUAL as enReadFile } from "./en-US/tool-manual/read-file.js";
import { READ_FILE_MANUAL as zhReadFile } from "./zh-CN/tool-manual/read-file.js";
import { WRITE_FILE_MANUAL as enWriteFile } from "./en-US/tool-manual/write-file.js";
import { WRITE_FILE_MANUAL as zhWriteFile } from "./zh-CN/tool-manual/write-file.js";
import { SEARCH_MANUAL as enSearch } from "./en-US/tool-manual/search.js";
import { SEARCH_MANUAL as zhSearch } from "./zh-CN/tool-manual/search.js";
import { PATCH_FILE_MANUAL as enPatchFile } from "./en-US/tool-manual/patch-file.js";
import { PATCH_FILE_MANUAL as zhPatchFile } from "./zh-CN/tool-manual/patch-file.js";
import { EXECUTE_SCRIPT_MANUAL as enExecuteScript } from "./en-US/tool-manual/execute-script.js";
import { EXECUTE_SCRIPT_MANUAL as zhExecuteScript } from "./zh-CN/tool-manual/execute-script.js";
import { EXECUTE_NATIVE_SCRIPT_MANUAL as enExecuteNativeScript } from "./en-US/tool-manual/execute-native-script.js";
import { EXECUTE_NATIVE_SCRIPT_MANUAL as zhExecuteNativeScript } from "./zh-CN/tool-manual/execute-native-script.js";
import { LIST_SKILLS_MANUAL as enListSkills } from "./en-US/tool-manual/list-skills.js";
import { LIST_SKILLS_MANUAL as zhListSkills } from "./zh-CN/tool-manual/list-skills.js";
import { CALL_SERVICE_MANUAL as enCallService } from "./en-US/tool-manual/call-service.js";
import { CALL_SERVICE_MANUAL as zhCallService } from "./zh-CN/tool-manual/call-service.js";
import { CALL_MCP_TASK_MANUAL as enCallMcpTask } from "./en-US/tool-manual/call-mcp-task.js";
import { CALL_MCP_TASK_MANUAL as zhCallMcpTask } from "./zh-CN/tool-manual/call-mcp-task.js";
import { SWITCH_MODEL_MANUAL as enSwitchModel } from "./en-US/tool-manual/switch-model.js";
import { SWITCH_MODEL_MANUAL as zhSwitchModel } from "./zh-CN/tool-manual/switch-model.js";
import { USER_INTERACTION_MANUAL as enUserInteraction } from "./en-US/tool-manual/user-interaction.js";
import { USER_INTERACTION_MANUAL as zhUserInteraction } from "./zh-CN/tool-manual/user-interaction.js";
import { ACCESS_CONNECTOR_MANUAL as enAccessConnector } from "./en-US/tool-manual/access-connector.js";
import { ACCESS_CONNECTOR_MANUAL as zhAccessConnector } from "./zh-CN/tool-manual/access-connector.js";
import { WEB_SEARCH_MANUAL as enWebSearch } from "./en-US/tool-manual/web-search.js";
import { WEB_SEARCH_MANUAL as zhWebSearch } from "./zh-CN/tool-manual/web-search.js";
import { MULTIMODAL_MANUAL as enMultimodal } from "./en-US/tool-manual/multimodal.js";
import { MULTIMODAL_MANUAL as zhMultimodal } from "./zh-CN/tool-manual/multimodal.js";
import { TASK_ORCHESTRATION_MANUAL as enTaskOrchestration } from "./en-US/tool-manual/task-orchestration.js";
import { TASK_ORCHESTRATION_MANUAL as zhTaskOrchestration } from "./zh-CN/tool-manual/task-orchestration.js";
import { HELP_MANUAL as enHelp } from "./en-US/tool-manual/help.js";
import { HELP_MANUAL as zhHelp } from "./zh-CN/tool-manual/help.js";
import { buildAccessibilityManual } from "../accessibility-manual.js";

const manualGroups = [
  [buildAccessibilityManual("en-US"), buildAccessibilityManual("zh-CN")],
  [enReadFile, zhReadFile],
  [enWriteFile, zhWriteFile],
  [enSearch, zhSearch],
  [enPatchFile, zhPatchFile],
  [enExecuteScript, zhExecuteScript],
  [enExecuteNativeScript, zhExecuteNativeScript],
  [enListSkills, zhListSkills],
  [enCallService, zhCallService],
  [enCallMcpTask, zhCallMcpTask],
  [enSwitchModel, zhSwitchModel],
  [enUserInteraction, zhUserInteraction],
  [enAccessConnector, zhAccessConnector],
  [enWebSearch, zhWebSearch],
  [enMultimodal, zhMultimodal],
  [enTaskOrchestration, zhTaskOrchestration],
  [enHelp, zhHelp],
];

export const EN_US_TOOL_MANUAL = {};
export const ZH_CN_TOOL_MANUAL = {};
for (const [enManual, zhManual] of manualGroups) {
  Object.assign(EN_US_TOOL_MANUAL, enManual);
  Object.assign(ZH_CN_TOOL_MANUAL, zhManual);
}
