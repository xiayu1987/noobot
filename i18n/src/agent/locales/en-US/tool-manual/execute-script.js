/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const EXECUTE_SCRIPT_MANUAL = {
  execute_script: {
    summary:
      "Run a shell script under the current execution isolation view, for work that genuinely needs a command line.",
    usage: [
      "{{tool:execute_script}}({ command, riskLevel, executionMode, includeLineNumbers, outputFiles })",
    ],
    params: {
      command: "Shell command. Must use the syntax of the interpreter declared by the runtime.",
      riskLevel:
        "Script risk level: low, medium, high, or critical. Destructive scripts must be marked critical.",
      executionMode:
        "foreground returns stdout/stderr; oversized and background output return attachments through transfers. Both modes wait for completion.",
      includeLineNumbers:
        "Whether output carries cat -n style line numbers (number\\ttext), off by default.",
      outputFiles:
        "Absolute paths to publish as session artifacts backed by attachment snapshots after a successful command. Check artifactPublication.status and reuse returned attachment references verbatim in replies.",
    },
    notes: [
      "Do not replace dedicated tools with commands: read with {{tool:read_file}}, edit with {{tool:patch_file}}, {{tool:search}} with search.",
      "Use paths relative to the current working directory; the interpreter and working directory come from the runtime environment section.",
      "background does not return early, and the command must not use background operators, nohup, or disown.",
      "overflowed marks oversized inline output; read the full result with attachmentRef from transfers.",
      "ok only means the process exited normally; judge command success by exitCode, where non-zero means the command failed.",
      "Builds, tests, lint, and type checks are the main use here; run them right after changing code.",
    ],
    pitfalls: [
      "Destructive work must declare its real risk level. High risk is blocked by default and cannot be silently downgraded.",
      "Recursive deletes, bulk overwrites, and production config changes need user confirmation first.",
      "Quote and escape externally sourced values when composing commands, to prevent command injection.",
    ],
  },
};
