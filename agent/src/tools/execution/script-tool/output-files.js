/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { open } from "node:fs/promises";
import { resolveMimeTypeFromFileName } from "@noobot/attachment-protocol/mime";
import { resolveAttachmentPolicy } from "@noobot/agent-config-protocol";
import { canPublishScriptOutputs } from "@noobot/execution-isolation-protocol/script-outcome";
import { PATH_CAPABILITIES, filePath as path } from "@noobot/path-resolver";
import { createLocator } from "@noobot/shared/locator";
import { createTransferPartIdentity, TRANSFER_REASON } from "@noobot/semantic-transfer-protocol";
import { tSystem } from "noobot-i18n/agent/system-text";
import { recoverableToolError } from "../../../shared/errors/index.js";
import { ERROR_CODE } from "../../../shared/errors/constants.js";
import { publishToolFileOutputs } from "../../core/session-file-publication.js";
import { isTransferPath } from "../runtime/transfer-workspace.js";
import { tTool } from "../../core/tool-i18n.js";
import {
  getBasePathFromAgentContext,
  getRuntimeFromAgentContext,
} from "../../../context/agent-context-accessor.js";
import { WORKSPACE_ACCESS } from "@noobot/execution-isolation-protocol";
import { TOOL_NAME } from "../../constants/index.js";
import { resolveAuthorizedUserWorkspaceFilePath } from "../../core/check-tool-input.js";
import { registerTransferAttachmentResources } from "../../core/resource-broker.js";

function assertWithinLimit({ value, limit, code, message, details }) {
  if (value <= limit) return;
  throw recoverableToolError(message, { code, details });
}

async function resolveOutput(agentContext, filePath, transferRoot, mustExist) {
  let resolution;
  try {
    resolution = await resolveAuthorizedUserWorkspaceFilePath({
      filePath,
      agentContext,
      fieldName: "outputFiles",
      mustExist,
      capability: PATH_CAPABILITIES.SCRIPT_OUTPUT,
      requiredExecutionRoot: transferRoot,
    });
  } catch (error) {
    if (!transferRoot || error.code !== ERROR_CODE.RECOVERABLE_PATH_OUT_OF_SCOPE) throw error;
    throw transferScopeError(agentContext, filePath, error);
  }
  if (transferRoot && !isTransferPath(path.relative(transferRoot, resolution.executionPath)))
    throw transferScopeError(agentContext, filePath);
  return resolution;
}

function transferScopeError(agentContext, filePath, cause) {
  const hint = tTool(getRuntimeFromAgentContext(agentContext), "tools.script.transferOutputPath");
  return recoverableToolError(cause ? `${cause.message} ${hint}` : hint, {
    code: ERROR_CODE.RECOVERABLE_PATH_OUT_OF_SCOPE,
    details: { ...cause?.details, field: "outputFiles", filePath, hint },
    cause,
  });
}

export async function planScriptOutputs({ agentContext, outputFiles, workspaceAccess }) {
  const transfer = workspaceAccess === WORKSPACE_ACCESS.TRANSFER;
  if (
    !transfer &&
    workspaceAccess !== WORKSPACE_ACCESS.DIRECT &&
    workspaceAccess !== WORKSPACE_ACCESS.MOUNTED
  )
    throw new Error("execution_output_access_invalid");
  const transferRoot = transfer ? getBasePathFromAgentContext(agentContext) : undefined;
  const policy = resolveAttachmentPolicy(getRuntimeFromAgentContext(agentContext).globalConfig);
  assertWithinLimit({
    value: outputFiles.length,
    limit: policy.maxFileCount,
    code: ERROR_CODE.RECOVERABLE_ATTACHMENT_COUNT_LIMIT_EXCEEDED,
    message: `${tSystem("attach.countExceedsLimit")}: ${outputFiles.length} > ${policy.maxFileCount}`,
    details: { receivedCount: outputFiles.length, maxFileCount: policy.maxFileCount },
  });
  const targets = new Map();
  for (const declaredPath of outputFiles) {
    const resolution = await resolveOutput(agentContext, declaredPath, transferRoot, false);
    if (targets.has(resolution.executionPath)) {
      throw recoverableToolError(`outputFiles: duplicate target ${declaredPath}`, {
        code: ERROR_CODE.RECOVERABLE_INVALID_INPUT,
      });
    }
    targets.set(resolution.executionPath, declaredPath);
  }
  const source = { agentContext, targets, policy, transferRoot, transfer };
  let snapshots;
  return {
    async prepareOutputs(manifest) {
      if (!transfer || !(manifest instanceof Map))
        throw new Error("execution_output_source_mismatch");
      snapshots = await snapshotOutputs(source, manifest);
    },
    async publish({ runtime, identity, runResult }) {
      if (!canPublishScriptOutputs(runResult) || !targets.size)
        return { transferEnvelopes: [], outputResources: [] };
      if (!transfer) snapshots = await snapshotOutputs(source);
      if (!snapshots) throw new Error("execution_output_snapshot_required");
      return persistScriptOutputFiles({ agentContext, runtime, identity, artifacts: snapshots });
    },
  };
}

async function snapshotOutputs(
  { agentContext, targets, policy, transferRoot, transfer },
  manifest,
) {
  const artifacts = [];
  let totalBytes = 0;
  for (const [target, declaredPath] of targets) {
    const resolution = await resolveOutput(agentContext, declaredPath, transferRoot, !transfer);
    if (resolution.executionPath !== target) throw new Error("execution_output_target_changed");
    const origin = createLocator(resolution.pathRef);
    const name = path.basename(target);
    const file = transfer ? manifest.get(path.relative(transferRoot, target)) : null;
    if (transfer && !file)
      throw recoverableToolError(`outputFiles: ${declaredPath} not found in returned workspace`, {
        code: ERROR_CODE.RECOVERABLE_FILE_NOT_FOUND,
      });
    await using handle = transfer ? null : await open(resolution.resourcePath, "r");
    const info = await handle?.stat();
    if (info && !info.isFile())
      throw recoverableToolError(`outputFiles: ${declaredPath} is not a regular file`, {
        code: ERROR_CODE.RECOVERABLE_INVALID_INPUT,
      });
    const size = transfer ? Buffer.byteLength(file.data, "base64") : info.size;
    assertWithinLimit({
      value: size,
      limit: policy.maxFileSizeBytes,
      code: ERROR_CODE.RECOVERABLE_ATTACHMENT_FILE_SIZE_LIMIT_EXCEEDED,
      message: `${tSystem("attach.fileTooLarge")}: ${name}, ${size} > ${policy.maxFileSizeBytes}`,
      details: {
        fileName: name,
        fileSizeBytes: size,
        maxFileSizeBytes: policy.maxFileSizeBytes,
      },
    });
    totalBytes += size;
    assertWithinLimit({
      value: totalBytes,
      limit: policy.maxTotalSizeBytes,
      code: ERROR_CODE.RECOVERABLE_ATTACHMENT_TOTAL_SIZE_LIMIT_EXCEEDED,
      message: `${tSystem("attach.totalSizeExceedsLimit")}: ${totalBytes} > ${policy.maxTotalSizeBytes}`,
      details: { totalSizeBytes: totalBytes, maxTotalSizeBytes: policy.maxTotalSizeBytes },
    });
    const contentBase64 = transfer ? file.data : await handle.readFile("base64");
    if (handle) await assertOutputVersion(handle, info, contentBase64);
    artifacts.push({
      name,
      mimeType: resolveMimeTypeFromFileName(name),
      contentBase64,
      origin,
      meta: { role: "output_file" },
    });
  }
  return artifacts;
}

async function assertOutputVersion(handle, info, contentBase64) {
  const current = await handle.stat();
  if (current.ctimeMs !== info.ctimeMs || Buffer.byteLength(contentBase64, "base64") !== info.size)
    throw new Error("execution_output_version_changed");
}

async function persistScriptOutputFiles({ agentContext, runtime, identity, artifacts }) {
  const persisted = await publishToolFileOutputs({
    runtime,
    artifacts,
    toolId: TOOL_NAME.EXECUTE_SCRIPT,
    outputKeys: artifacts.map(({ origin }) => JSON.stringify(origin)),
    generationSource: TRANSFER_REASON.EXECUTE_SCRIPT_OUTPUT_FILES,
    reason: TRANSFER_REASON.EXECUTE_SCRIPT_OUTPUT_FILES,
    identity: createTransferPartIdentity(identity, TRANSFER_REASON.EXECUTE_SCRIPT_OUTPUT_FILES),
    meta: { contentOmitted: true },
  });
  return {
    transferEnvelopes: persisted.transferEnvelopes,
    publicationResult: { artifactPublication: persisted.artifactPublication },
    outputResources: registerTransferAttachmentResources({
      agentContext,
      attachments: persisted.attachments,
    }),
  };
}
