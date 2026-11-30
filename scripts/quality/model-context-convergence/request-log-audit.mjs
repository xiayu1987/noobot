/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  MODEL_OPERATION_KIND,
  readModelRequestBodyCompleteness,
  validateModelIncompleteRequestTerminal,
} from "@noobot/model-protocol/protocol";
import { text } from "@noobot/shared/value";

function sliceJsonObject(inputText = "", start = 0) {
  let depth = 0;
  let quote = "";
  for (let index = start; index < inputText.length; index += 1) {
    const char = inputText[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"') quote = char;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return inputText.slice(start, index + 1);
  }
  return inputText.slice(start);
}

function extractRequestBodies(entries) {
  const bodies = [];
  for (const entry of entries) {
    if (!entry.startsWith("[Request]")) continue;
    const bodyIndex = entry.search(/^Body:/m);
    if (bodyIndex < 0) continue;
    const start = entry.indexOf("{", bodyIndex);
    bodies.push({
      text: start < 0 ? "" : sliceJsonObject(entry, start),
      headerText: entry.slice(0, bodyIndex),
      operationKind: requestOperationKind(entry.slice(0, bodyIndex)),
    });
  }
  return bodies;
}

function requestOperationKind(headerText = "") {
  const match = headerText.match(/"x-model-operation"\s*:\s*"([^"]*)"/i);
  return text(match?.[1]);
}

function requestMessages(body = {}) {
  if (Array.isArray(body?.messages)) {
    let system = [];
    if (typeof body.system === "string") system = [body.system];
    else if (Array.isArray(body.system)) {
      system = body.system.filter((block) => block?.type === "text").map((block) => block.text);
    }
    return [
      ...system.filter((content) => text(content)).map((content) => ({ role: "system", content })),
      ...body.messages,
    ];
  }
  const input =
    typeof body?.input === "string"
      ? [{ role: "user", content: body.input }]
      : Array.isArray(body?.input)
        ? body.input
        : [];
  const instructions = text(body?.instructions);
  return instructions ? [{ role: "system", content: instructions }, ...input] : input;
}

function mediaGenerationMessages(body = {}) {
  const prompts = [body.prompt, body.input?.prompt].map((value) => text(value)).filter(Boolean);
  const messages = prompts.map((content) => ({ role: "user", content }));
  for (const entries of [body.contents, body.content, body.input, body.input?.messages]) {
    if (Array.isArray(entries)) messages.push(...entries);
  }
  return messages;
}

const REQUEST_AUDIT_RULES = Object.freeze({
  [MODEL_OPERATION_KIND.CHAT]: { messages: requestMessages, requiresSystem: true },
  [MODEL_OPERATION_KIND.WEB_SEARCH]: { messages: requestMessages, requiresSystem: false },
  [MODEL_OPERATION_KIND.MULTIMODAL_PARSE]: {
    messages: requestMessages,
    requiresSystem: false,
  },
  [MODEL_OPERATION_KIND.MEDIA_GENERATION]: {
    messages: mediaGenerationMessages,
    requiresSystem: false,
  },
});

function messageRole(message = {}) {
  return text(message?.role).toLowerCase();
}

function isSystemLike(message) {
  const role = messageRole(message);
  return role === "system" || role === "developer";
}

function hasOnlyHarnessSystem(messages) {
  const systemMessages = messages.filter(isSystemLike);
  return (
    systemMessages.length > 0 &&
    systemMessages.every((message) => {
      const content = String(message?.content || "");
      return (
        content.includes("HARNESS_POLICY_SELECTION") ||
        content.includes("noobot-harness-current-task-goal") ||
        content.includes("[CURRENT_TASK_GOAL]")
      );
    })
  );
}

function findLateSystemMessages(messages) {
  let seenConversation = false;
  const late = [];
  messages.forEach((message, index) => {
    if (!isSystemLike(message)) {
      seenConversation = true;
      return;
    }
    if (!seenConversation) return;
    const content =
      typeof message?.content === "string"
        ? message.content
        : JSON.stringify(message?.content ?? "");
    late.push(
      `${index}:${messageRole(message)}:${String(content).slice(0, 80).replace(/\s+/g, " ")}`,
    );
  });
  return late;
}

export function validateRequestLogOrder(logPaths, { fail, pass }) {
  const audit = { terminals: [], incompleteRequests: [] };
  let checked = 0;
  for (const logPath of logPaths) checked += auditRequestLog(logPath, { fail, pass }, audit);
  for (const { logPath, headerText } of audit.incompleteRequests) {
    try {
      validateModelIncompleteRequestTerminal(headerText, audit.terminals);
    } catch (error) {
      fail(`request log incomplete request terminal invalid: ${logPath}`, error.message);
    }
  }
  if (!checked) fail(`request log has no auditable request messages: ${logPaths.join(", ")}`);
}

function auditRequestLog(logPath, { fail, pass }, audit) {
  const fullPath = path.isAbsolute(logPath) ? logPath : path.join(process.cwd(), logPath);
  if (!existsSync(fullPath)) {
    fail(`missing request log: ${logPath}`);
    return 0;
  }
  const entries = readFileSync(fullPath, "utf8").split(/^(?=\[(?:Request|Terminal)\]\s*$)/m);
  audit.terminals.push(
    ...entries
      .filter((entry) => entry.startsWith("[Terminal]"))
      .map((entry) => entry.slice(0, entry.search(/^Body:/m))),
  );
  const bodies = extractRequestBodies(entries);
  let checked = 0;
  let incomplete = 0;
  for (const [bodyIndex, { text: bodyText, headerText, operationKind }] of bodies.entries()) {
    let bodyComplete;
    try {
      bodyComplete = readModelRequestBodyCompleteness(headerText);
    } catch (error) {
      fail(`request log body completeness invalid: ${logPath}`, error.message);
      continue;
    }
    const rule = REQUEST_AUDIT_RULES[operationKind];
    if (!rule) {
      fail(
        `request log has unknown x-model-operation: ${logPath} Body#${bodyIndex + 1}`,
        `x-model-operation must be one of ${Object.values(MODEL_OPERATION_KIND).join(", ")}, got "${operationKind}"`,
      );
      continue;
    }
    if (!bodyComplete) {
      audit.incompleteRequests.push({ logPath, headerText });
      incomplete += 1;
      continue;
    }
    let body;
    try {
      body = JSON.parse(bodyText);
    } catch (error) {
      fail(`request log Body JSON parse failed: ${logPath}`, error?.message || String(error));
      continue;
    }
    const messages = rule.messages(body);
    if (!messages.length) continue;
    checked += 1;
    const requiresConstructedSystem = rule.requiresSystem;
    if (requiresConstructedSystem && !messages.some(isSystemLike)) {
      fail(
        `request log missing constructed system block: ${logPath} Body#${bodyIndex + 1}`,
        "model request must include constructed system/developer messages before history/incremental.",
      );
    } else if (requiresConstructedSystem && hasOnlyHarnessSystem(messages)) {
      fail(
        `request log system block only contains harness injections: ${logPath} Body#${bodyIndex + 1}`,
        "constructed agent system context was not present; harness policy/goal cannot replace system.",
      );
    }
    const late = findLateSystemMessages(messages);
    if (late.length) {
      fail(
        `request log order violation: ${logPath} Body#${bodyIndex + 1}`,
        `system/developer must be before history/incremental, but found after conversation:\n  ${late.join("\n  ")}`,
      );
    }
  }
  if (checked)
    pass(
      `request log order checked: ${logPath} (${checked} requests) (incomplete transport bodies=${incomplete})`,
    );
  return checked;
}
