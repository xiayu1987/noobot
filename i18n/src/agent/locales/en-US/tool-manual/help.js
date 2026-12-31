/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const HELP_MANUAL = {
  help: {
    summary:
      "Look up tool manuals, memory catalogs, runtime, context, attachments, or isolation facts, or manage background tasks in this session.",
    usage: [
      "{{tool:help}}()",
      "{{tool:help}}({ command: '--tasks --id <taskId>' })",
      "{{tool:help}}({ command: '--tasks --id <taskId> --stop normal' })",
      "{{tool:help}}({ command: '--tools' })",
      "{{tool:help}}({ command: '--tools --name {{tool:read_file}}' })",
      "{{tool:help}}({ command: '--tools --name {{tool:execute_native_script}} --capability browser' })",
      "{{tool:help}}({ command: '--models' })",
      "{{tool:help}}({ command: '--experience' })",
      "{{tool:help}}({ command: '--memory' })",
      "{{tool:help}}({ command: '--runtime' })",
      "{{tool:help}}({ command: '--context' })",
      "{{tool:help}}({ command: '--attachs' })",
      "{{tool:help}}({ command: '--attachs --id <attachmentId>' })",
      "{{tool:help}}({ command: '--attachs --source model' })",
      "{{tool:help}}({ command: '--isolation' })",
    ],
    params: {
      command:
        "Command-line string. The first token must be --command, the rest are --option value pairs. Omit or pass empty to list available commands.",
    },
    notes: [
      "--tasks lists background tasks. Check details before requesting --stop normal. Use --stop force only when allowed and necessary. Verify task status; an accepted request does not confirm exit.",
      "--tools without options lists queryable tool names; --name returns one tool's shared manual and queryable specialized capabilities; --capability returns the binding relationship and unique manual for one specialized capability.",
      "--models returns the model in use plus the models available to this session, including each model's multimodal generation and parsing capabilities. Check it before handing images, documents, audio or video to a model.",
      "--experience returns experience memory paths and --memory returns long and short memory plus daily, weekly, monthly and yearly summary paths; read both with {{tool:read_file}} or search.",
      "--runtime returns the current path view, relative path base, working directories, allowed roots, and sandbox shape. Check it before assuming a path is reachable by file tools.",
      "--context returns the current turn identity (userId, sessionId, dialogProcessId, turnScopeId and more), the caller and a timestamp. It carries no configuration and no secrets.",
      "--attachs without options returns the current session attachments grouped by source; --id returns one attachment detail and --source filters by user, model, email or subtask.",
      "--isolation returns the isolation mode list and the execution class of every tool. Check it to tell whether a tool runs on the host or in a sandbox.",
      "Every directory and attachment path is projected through the path-resolver and execution-isolation-protocol contracts before being returned. The view is decided by the runtime, never by the caller.",
      "When a tool's parameters or capability boundary are unclear, read the manual before calling. It is faster than trial and error.",
    ],
    pitfalls: [
      "Commands need the -- prefix and only one command is allowed per call; multiple commands are rejected.",
      "Use the registered tool name for --name, not a description or an alias.",
      "--capability must be used with --name and its value must come from the capabilities returned by that tool's top-level manual.",
      "Options are bound to commands. Passing an unsupported option is rejected; see usage for valid combinations.",
      "--attachs depends on session identity and the attachment service; when either is missing it fails instead of returning an empty list.",
      "Returned attachment paths are projected references. Pass them to later tools as-is and never concatenate or rewrite them.",
      "This tool only reads documentation. It performs no domain action and does not count as having called the tool it describes.",
    ],
  },
};
