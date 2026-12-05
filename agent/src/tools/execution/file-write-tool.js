/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path, PATH_CAPABILITIES, TOOL_PATH_CONTRACTS } from "@noobot/path-resolver";
import { structuredTool } from "../core/structured-tool.js";
import { z } from "zod";
import { assertValidFileNameFromPath, projectToolPathRef } from "../core/check-tool-input.js";
import { ERROR_CODE } from "../../shared/errors/constants.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import {
  assertSessionFilePublisher,
  publishMutationOutputs,
} from "../core/session-file-publication.js";
import { registerResource } from "../core/resource-broker.js";
import { createFileSourceSchema, resolveFileInput } from "../core/file-input.js";
import { tTool } from "../core/tool-i18n.js";
import { TOOL_NAME } from "../constants/index.js";
import {
  RESOURCE_OPERATION,
  SECURITY_EVIDENCE_SOURCE,
  classifyResourceRisk,
} from "@noobot/security-assessment-protocol";
import { confirmToolOperation, createRiskLevelSchema } from "./tool-risk.js";
import { applyFileMutation } from "./file-mutation-service.js";
import { FILE_TEXT_ENCODING_INPUTS } from "@noobot/file-mutation-protocol";
import {
  buildFileToolDescription,
  resolveFileResourceRiskScope,
  mutationLocator,
  resolveRuntimeFileMutationRoot,
  resourceFileName,
} from "./file-tool-shared.js";

export function createWriteFileTool({ agentContext, runtime, workspaceIo }) {
  return structuredTool(
    runtime,
    async ({ filePath, content, overwrite = true, riskLevel, encoding, publish }, config) => {
      if (typeof filePath === "string")
        assertValidFileNameFromPath({ filePath, fieldName: "filePath", agentContext });
      const resolvedInput = await resolveFileInput({
        source: filePath,
        agentContext,
        fieldName: "filePath",
        mustExist: false,
        capability: PATH_CAPABILITIES.FILE_WRITE,
      });
      const resolvedPath = resolvedInput.executionPath;
      const resourcePath = resolvedInput.resourcePath;
      const pathRef = resolvedInput.pathRef;
      await confirmToolOperation({
        agentContext,
        runtime,
        declaredRiskLevel: riskLevel,
        serverEvidence: {
          source: SECURITY_EVIDENCE_SOURCE.NORMALIZED_RESOURCE,
          riskLevel: classifyResourceRisk({
            operation: RESOURCE_OPERATION.WRITE,
            scope: resolveFileResourceRiskScope({
              pathRef,
              resourcePath,
              runtime,
            }),
          }),
        },
        toolName: TOOL_NAME.WRITE_FILE,
        operation: "write file",
        target: projectToolPathRef(pathRef),
        reason: "The final normalized resource requires confirmation under the server path policy.",
      });
      if (overwrite === false && (await workspaceIo.exists(resolvedPath))) {
        const message = tTool(runtime, "tools.file.writeAlreadyExists");
        return toToolJsonResult(TOOL_NAME.WRITE_FILE, {
          ok: false,
          code: ERROR_CODE.RECOVERABLE_FILE_ALREADY_EXISTS,
          error: message,
          path: projectToolPathRef(pathRef),
          fileName: path.basename(resolvedPath),
        });
      }
      const identity = config.configurable?.transferIdentity;
      if (publish) assertSessionFilePublisher(runtime, identity);
      let bytes;
      const mutation = await applyFileMutation({
        filePath: resolvedPath,
        locator: mutationLocator(pathRef),
        content,
        encoding,
        operation: "replace",
        mutationRoot: resolveRuntimeFileMutationRoot(runtime),
        sessionScope: runtime.systemRuntime.persistenceScope,
        stageBytes: (target, value) => {
          if (publish) bytes = value;
          return workspaceIo.writeBytes(target, value);
        },
      });
      const publication = publish
        ? await publishMutationOutputs({
            runtime,
            identity,
            toolId: TOOL_NAME.WRITE_FILE,
            outputs: [{ pathRef, bytes }],
          })
        : {};
      const resource = await registerResource({
        agentContext,
        executionPath: resolvedPath,
        logicalPathRef: pathRef,
        capabilities: { read: true, write: true, scriptInput: true },
      });
      return toToolJsonResult(TOOL_NAME.WRITE_FILE, {
        ...mutation,
        ...publication,
        path: projectToolPathRef(pathRef),
        fileName: resourceFileName(resource),
        outputResources: [resource],
      });
    },
    {
      name: TOOL_NAME.WRITE_FILE,
      metadata: { pathContract: TOOL_PATH_CONTRACTS.fileWrite },
      description: buildFileToolDescription(runtime, "tools.file.writeDescription"),
      schema: z.strictObject({
        encoding: z
          .enum(FILE_TEXT_ENCODING_INPUTS)
          .default("auto")
          .describe(tTool(runtime, "tools.file.fieldEncoding")),
        filePath: createFileSourceSchema({
          filePathDescription: tTool(runtime, "tools.file.writeFilePathField"),
        }),
        content: z.string().describe(tTool(runtime, "tools.file.writeContentField")),
        publish: z.boolean().optional().describe(tTool(runtime, "tools.file.writePublishField")),
        overwrite: z
          .boolean()
          .optional()
          .default(true)
          .describe(tTool(runtime, "tools.file.writeOverwriteField")),
        riskLevel: createRiskLevelSchema(runtime, "tools.file.writeRiskLevelField"),
      }),
    },
    agentContext,
  );
}
