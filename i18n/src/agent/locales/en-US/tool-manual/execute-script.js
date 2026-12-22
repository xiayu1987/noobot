/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { INVOCATION_TOOL_SCHEMA } from "../tool-schema/invocation.js";

export const EXECUTE_SCRIPT_MANUAL = {
  execute_script: {
    summary:
      "Run a shell script under the current execution isolation view, for work that genuinely needs a command line.",
    usage: [
      "{{tool:execute_script}}({ command, riskLevel, outputCapture, includeLineNumbers, outputFiles })",
    ],
    params: {
      command: "Shell command. Must use the syntax of the interpreter declared by the runtime.",
      riskLevel:
        "Script risk level: low, medium, high, or critical. Destructive scripts must be marked critical.",
      outputCapture: INVOCATION_TOOL_SCHEMA.execute_script.params.outputCapture.text,
      includeLineNumbers:
        "Whether output carries cat -n style line numbers (number\\ttext), off by default.",
      outputFiles: INVOCATION_TOOL_SCHEMA.execute_script.params.outputFiles.text,
    },
    notes: [
      "Do not replace dedicated tools with commands: read with {{tool:read_file}}, edit with {{tool:patch_file}}, {{tool:search}} with search.",
      "Use the interpreter, working directory and paths declared by the active tool. Check artifactPublication.status for delivery.",
      "After a background handoff receipt, query {{tool:help}} --tasks and avoid submitting the same operation again. Tasks continue after the conversation turn ends and can be inspected and terminated in session artifacts.",
      "overflowed marks oversized inline output; read the full result with attachmentRef from transfers.",
      "ok indicates actual tool execution success. A non-zero exitCode means command failure. A background handoff receipt has no confirmed execution outcome.",
      "Builds, tests, lint, and type checks are the main use here; run them right after changing code.",
    ],
    pitfalls: [
      "Destructive work must declare its real risk level. High risk is blocked by default and cannot be silently downgraded.",
      "Recursive deletes, bulk overwrites, and production config changes need user confirmation first.",
      "Quote and escape externally sourced values when composing commands, to prevent command injection.",
    ],
  },
};
