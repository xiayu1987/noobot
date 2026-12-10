/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { structuredTool } from "../core/structured-tool.js";
import { z } from "zod";
import { recoverableToolError } from "../../shared/errors/index.js";
import { getRuntimeFromAgentContext } from "../../context/agent-context-accessor.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import { tTool } from "../core/tool-i18n.js";
import { ERROR_CODE } from "../../shared/errors/constants.js";
import {
  SENSITIVE_FIELD_PATTERNS,
  normalizeSensitiveFieldText,
  canonicalSensitiveFieldText,
} from "../core/sensitive-field-patterns.js";
import { TOOL_NAME } from "../constants/index.js";
import { resolveUserInteractionAuthority } from "../core/user-interaction-authority.js";
import { isPlainObject, text } from "@noobot/shared/value";

function tUserInteraction(runtime = {}, key = "", params = {}) {
  return tTool(runtime, `tools.user_interaction.${text(key)}`, params);
}

const SENSITIVE_FIELD_KEYWORDS = [
  ...SENSITIVE_FIELD_PATTERNS,
  "passwd",
  "pwd",
  "secret",
  "auth",
  "authorization",
  "bearer",
  "cookie",
  "session",
  "apikey",
  "app_key",
  "app_secret",
  "access_key",
  "access_token",
  "refresh_token",
  "private_key",
  "public_key",
  "client_secret",
  "client_id",
  "credential",
  "credentials",
  "uri",
  "conn_str",
  "密钥",
  "密码",
  "口令",
  "私钥",
  "公钥",
  "连接串",
  "连接字符串",
  "数据库连接",
  "令牌",
  "凭证",
];

const SENSITIVE_KEYWORD_FORMS = SENSITIVE_FIELD_KEYWORDS.map((keyword) => ({
  normalized: normalizeSensitiveFieldText(keyword),
  canonical: canonicalSensitiveFieldText(keyword),
}));
const SENSITIVE_FIELD_REGEXES = [
  /\b(api|access|refresh|bearer|auth|session)[_\s-]?(key|token|secret)\b/i,
  /\b(connection|conn|database|db)[_\s-]?(string|url|uri|dsn)\b/i,
  /\b(private|public|ssh|client)[_\s-]?key\b/i,
  /(密码|口令|密钥|私钥|公钥|连接串|连接字符串|凭证|令牌)/,
];

function matchesSensitiveKeyword(input, keyword) {
  return input.includes(keyword) || (input.length >= 4 && keyword.includes(input));
}

function isSensitiveField({ name, displayName, description }) {
  const texts = [name, displayName, description].map(normalizeSensitiveFieldText);
  const merged = texts.join(" ");
  if (SENSITIVE_FIELD_REGEXES.some((pattern) => pattern.test(merged))) return true;
  return texts.some((input) => {
    const canonicalInput = canonicalSensitiveFieldText(input);
    return SENSITIVE_KEYWORD_FORMS.some(
      ({ normalized, canonical }) =>
        matchesSensitiveKeyword(input, normalized) ||
        matchesSensitiveKeyword(canonicalInput, canonical),
    );
  });
}

function parseInteractionFields(fields, schema, runtime) {
  try {
    const payload = typeof fields === "string" ? JSON.parse(fields) : fields;
    return schema.parse(payload).fields;
  } catch (error) {
    throw recoverableToolError(
      tUserInteraction(runtime, "invalidFieldsPayload", { reason: error.message }),
      { code: ERROR_CODE.RECOVERABLE_INVALID_TOOL_INPUT },
    );
  }
}

function serializeInteractionResult(result, fields, runtime) {
  if (isPlainObject(result) && result.confirmed === false) {
    throw recoverableToolError(tUserInteraction(runtime, "cancelled"), {
      code: ERROR_CODE.RECOVERABLE_USER_CANCELLED,
      details: {
        confirmed: false,
        cancelled: true,
        response: String(result.response || tUserInteraction(runtime, "cancelled")),
      },
    });
  }

  if (fields.length === 0) {
    return toToolJsonResult(TOOL_NAME.USER_INTERACTION, {
      ok: true,
      confirmed: true,
      response: String(result?.response || ""),
    });
  }
  if (!isPlainObject(result)) {
    throw recoverableToolError(tUserInteraction(runtime, "invalidResponseObject"), {
      code: ERROR_CODE.RECOVERABLE_INVALID_RESPONSE_OBJECT,
    });
  }
  for (const field of fields) {
    const key = text(field.name);
    if (!field.required || !key || text(result[key])) continue;
    throw recoverableToolError(tUserInteraction(runtime, "missingRequiredField", { key }), {
      code: ERROR_CODE.RECOVERABLE_MISSING_REQUIRED_FIELD,
      details: { key },
    });
  }
  return toToolJsonResult(TOOL_NAME.USER_INTERACTION, { ok: true, confirmed: true, ...result });
}

export function createUserInteractionTool({ agentContext }) {
  const runtime = getRuntimeFromAgentContext(agentContext);
  const bridge = runtime.userInteractionBridge || null;
  const interactionAuthority = resolveUserInteractionAuthority(agentContext);
  const fieldSchema = z.strictObject({
    name: z.string().min(1).describe(tTool(runtime, "tools.user_interaction.fieldName")),
    displayName: z
      .string()
      .min(1)
      .describe(tTool(runtime, "tools.user_interaction.fieldDisplayName")),
    required: z.boolean().describe(tTool(runtime, "tools.user_interaction.fieldRequired")),
    description: z
      .string()
      .optional()
      .default("")
      .describe(tTool(runtime, "tools.user_interaction.fieldDescription")),
  });

  const fieldsPayloadSchema = z.strictObject({
    fields: z
      .array(fieldSchema)
      .default([])
      .describe(tTool(runtime, "tools.user_interaction.fieldFields")),
  });

  const userInteractionTool = structuredTool(
    runtime,
    async ({ content, timeoutMs, fields = {} }, config) => {
      if (!bridge?.requestUserInteraction) {
        throw recoverableToolError(tUserInteraction(runtime, "bridgeMissing"), {
          code: ERROR_CODE.RECOVERABLE_USER_INTERACTION_BRIDGE_MISSING,
        });
      }

      const interactionContent = text(content);
      if (!interactionContent) {
        throw recoverableToolError(tUserInteraction(runtime, "contentRequired"), {
          code: ERROR_CODE.RECOVERABLE_INPUT_MISSING,
        });
      }

      const interactionFields = parseInteractionFields(fields, fieldsPayloadSchema, runtime);
      if (interactionFields.some(isSensitiveField)) {
        throw recoverableToolError(tUserInteraction(runtime, "sensitiveFieldsBlocked"), {
          code: ERROR_CODE.RECOVERABLE_SENSITIVE_FIELDS_BLOCKED,
        });
      }

      const result = await bridge.requestUserInteraction({
        authority: interactionAuthority,
        interactionId: text(config?.configurable?.noobotHookContext?.call?.id),
        content: interactionContent,
        fields: interactionFields,
        requireEncryption: false,
        toolName: TOOL_NAME.USER_INTERACTION,
        timeoutMs,
        lifecycle: "pending",
        resolvedBy: "",
      });

      return serializeInteractionResult(result, interactionFields, runtime);
    },
    {
      name: TOOL_NAME.USER_INTERACTION,
      description: tTool(runtime, "tools.user_interaction.description"),
      schema: z.strictObject({
        content: z.string().min(1).describe(tTool(runtime, "tools.user_interaction.fieldContent")),
        timeoutMs: z.number().int().positive().optional(),
        fields: z
          .union([z.string(), fieldsPayloadSchema])
          .optional()
          .describe(tTool(runtime, "tools.user_interaction.fieldFieldsPayload")),
      }),
    },
    agentContext,
  );

  return [userInteractionTool];
}
