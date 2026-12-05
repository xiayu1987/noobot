/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile } from "node:fs/promises";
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
import { TOOL_NAME } from "../../constants/index.js";
import { resolveAuthorizedUserWorkspaceFilePath } from "../../core/check-tool-input.js";
import { registerTransferAttachmentResources } from "../../core/resource-broker.js";

function assertWithinLimit({ value, limit, code, message, details }) {
  if (value <= limit) return;
  throw recoverableToolError(message, { code, details });
}

export async function assertScriptOutputFilesAuthorized({ agentContext, outputFiles = [] } = {}) {
  for (const declaredPath of outputFiles) {
    await resolveAuthorizedUserWorkspaceFilePath({
      filePath: declaredPath,
      agentContext,
      fieldName: "outputFiles",
      mustExist: false,
      capability: PATH_CAPABILITIES.SCRIPT_OUTPUT,
    });
  }
}

export async function persistScriptOutputFiles({
  agentContext,
  runtime,
  identity,
  outputFiles,
  runResult,
}) {
  if (!canPublishScriptOutputs(runResult) || !outputFiles.length)
    return { transferEnvelopes: [], outputResources: [] };
  const policy = resolveAttachmentPolicy(runtime.globalConfig);
  assertWithinLimit({
    value: outputFiles.length,
    limit: policy.maxFileCount,
    code: ERROR_CODE.RECOVERABLE_ATTACHMENT_COUNT_LIMIT_EXCEEDED,
    message: `${tSystem("attach.countExceedsLimit")}: ${outputFiles.length} > ${policy.maxFileCount}`,
    details: { receivedCount: outputFiles.length, maxFileCount: policy.maxFileCount },
  });
  const artifacts = [];
  let totalBytes = 0;
  for (const declaredPath of outputFiles) {
    const resolution = await resolveAuthorizedUserWorkspaceFilePath({
      filePath: declaredPath,
      agentContext,
      fieldName: "outputFiles",
      mustExist: true,
      capability: PATH_CAPABILITIES.SCRIPT_OUTPUT,
    });

    const origin = createLocator(resolution.pathRef);
    const bytes = await readFile(resolution.resourcePath);
    const name = path.basename(resolution.executionPath);
    assertWithinLimit({
      value: bytes.length,
      limit: policy.maxFileSizeBytes,
      code: ERROR_CODE.RECOVERABLE_ATTACHMENT_FILE_SIZE_LIMIT_EXCEEDED,
      message: `${tSystem("attach.fileTooLarge")}: ${name}, ${bytes.length} > ${policy.maxFileSizeBytes}`,
      details: {
        fileName: name,
        fileSizeBytes: bytes.length,
        maxFileSizeBytes: policy.maxFileSizeBytes,
      },
    });
    totalBytes += bytes.length;
    assertWithinLimit({
      value: totalBytes,
      limit: policy.maxTotalSizeBytes,
      code: ERROR_CODE.RECOVERABLE_ATTACHMENT_TOTAL_SIZE_LIMIT_EXCEEDED,
      message: `${tSystem("attach.totalSizeExceedsLimit")}: ${totalBytes} > ${policy.maxTotalSizeBytes}`,
      details: { totalSizeBytes: totalBytes, maxTotalSizeBytes: policy.maxTotalSizeBytes },
    });
    artifacts.push({
      name,
      mimeType: resolveMimeTypeFromFileName(name),
      contentBase64: bytes.toString("base64"),
      origin,
      meta: { role: "output_file" },
    });
  }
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
