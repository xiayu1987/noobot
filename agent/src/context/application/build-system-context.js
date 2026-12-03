/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  isContextSectionSelected,
  normalizeContextSectionSelection,
} from "@noobot/agent-config-protocol/enums";
import { normalizeSelectedConnectorIds } from "@noobot/connector-protocol";
import { isFunction } from "@noobot/shared/value";
import { readServerClock } from "@noobot/session-protocol/server-clock";
import { resolveScenarioProfile } from "../builders/scenario-resolver.js";
import { composeSystemInfoSections } from "../formatters/system-prompt-formatter.js";
import { resolveConnectorStatusSection } from "../providers/connector-status-provider.js";
import {
  buildDynamicInfo,
  buildStaticInfo,
  resolveContextIdentityInfo,
} from "../providers/environment-provider.js";
import { resolveAvailableMcpServers } from "../providers/mcp-provider.js";
import { resolveModelSection } from "../providers/model-provider.js";
import { resolveServices } from "../providers/service-provider.js";
import { resolveSkills } from "../providers/skills-resolver.js";
import { loadSystemPrompt } from "../providers/system-prompt-loader.js";

export function buildSystemRuntime({ identity, runConfig, botManager, isSuperUser, now }) {
  if (typeof isSuperUser !== "boolean") {
    throw new TypeError("buildSystemRuntime requires boolean isSuperUser");
  }
  const dynamicInfo = buildDynamicInfo({ identity, runConfig, now });
  const startupDependencies = botManager.startupContext.runtime.dependencies;
  const runtimeWithStartup =
    startupDependencies === null
      ? dynamicInfo
      : { ...dynamicInfo, desktopDependencySources: startupDependencies.sourceSummary };
  return { ...runtimeWithStartup, isSuperUser };
}

function buildRuntimeInfo({
  enabled,
  identity,
  globalConfig,
  runtimeBasePath,
  runConfig,
  botManager,
  now,
}) {
  const identityInfo = resolveContextIdentityInfo({ userId: identity.userId, globalConfig });
  if (!enabled("system_runtime")) {
    return { staticInfo: { identity: identityInfo }, dynamicInfo: {} };
  }
  return {
    staticInfo: buildStaticInfo({ runtimeBasePath, identity: identityInfo, globalConfig }),
    dynamicInfo: buildSystemRuntime({
      identity,
      runConfig,
      botManager,
      isSuperUser: identityInfo.isSuperUser,
      now: readServerClock(now),
    }),
  };
}

export async function buildSystemContext({
  identity,
  globalConfig,
  runConfig,
  contextPolicy,
  effectiveConfig,
  runtimeBasePath,
  longMemory,
  skillService,
  botManager,
  userMessageAttachments,
  resolveWorkspaceDirectories,
  now,
}) {
  if (!isFunction(now)) throw new TypeError("buildSystemContext requires now function");
  const includeSet = normalizeContextSectionSelection(contextPolicy.promptSections);
  const enabled = (section) => isContextSectionSelected(includeSet, section);
  const selectedConnectorIds = normalizeSelectedConnectorIds(runConfig.selectedConnectorIds);
  const includeConnectors = enabled("connectors") || selectedConnectorIds.length > 0;
  const locale = runConfig.locale || "zh-CN";
  const scenarioProfile = resolveScenarioProfile({ runConfig });

  const attachmentsAvailableToRuntime = contextPolicy.runtimeCapabilities.attachments;
  const [systemPrompt, skills, attachments, workspaceDirectories, connectorStatusSection] =
    await Promise.all([
      enabled("base_prompt") ? loadSystemPrompt({ locale }) : "",
      enabled("skills") ? resolveSkills({ skillService, userId: identity.userId }) : [],
      attachmentsAvailableToRuntime ? userMessageAttachments : [],
      enabled("system_runtime") ? resolveWorkspaceDirectories(runtimeBasePath) : [],
      includeConnectors
        ? resolveConnectorStatusSection({
            userId: identity.userId,
            selectedConnectorIds,
            connectorAccessPort: botManager?.connectorAccessPort,
          })
        : {},
    ]);
  const services = enabled("services")
    ? resolveServices(effectiveConfig, { includeRefs: scenarioProfile?.services || [] })
    : [];
  const mcpServers = enabled("mcp_servers")
    ? resolveAvailableMcpServers(effectiveConfig, {
        includeNames: scenarioProfile?.mcpServers || [],
      })
    : [];
  const modelSection = enabled("model")
    ? resolveModelSection({
        effectiveConfig,
        selectedModel: runConfig.selectedModel,
        scenario: runConfig.scenario,
      })
    : {};
  const { staticInfo, dynamicInfo } = buildRuntimeInfo({
    enabled,
    identity,
    globalConfig,
    runtimeBasePath,
    runConfig,
    botManager,
    now,
  });
  return {
    systemContext: composeSystemInfoSections({
      locale,
      systemPrompt,
      staticInfo,
      dynamicInfo,
      scenarioSection: enabled("scenario") ? scenarioProfile : {},
      longMemory: enabled("long_memory") ? longMemory : null,
      workspaceDirectories,
      modelSection,
      skills,
      services,
      mcpServers,
      attachments: enabled("attachments") ? attachments : [],
      connectorStatusSection,
    }),
    attachments,
  };
}
