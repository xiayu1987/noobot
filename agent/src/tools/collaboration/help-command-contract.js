/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const HELP_COMMAND = Object.freeze({
  TASKS: "tasks",
  TOOLS: "tools",
  MODELS: "models",
  EXPERIENCE: "experience",
  MEMORY: "memory",
  RUNTIME: "runtime",
  CONTEXT: "context",
  ATTACHS: "attachs",
  ISOLATION: "isolation",
});

export const HELP_OPTION = Object.freeze({
  WAIT_MS: "wait-ms",
  STATUS: "status",
  SCOPE: "scope",
  NAME: "name",
  CAPABILITY: "capability",
  ID: "id",
  SOURCE: "source",
  STOP: "stop",
});

export const HELP_COMMAND_OPTIONS = Object.freeze({
  [HELP_COMMAND.TASKS]: Object.freeze([
    HELP_OPTION.ID,
    HELP_OPTION.WAIT_MS,
    HELP_OPTION.STATUS,
    HELP_OPTION.SCOPE,
    HELP_OPTION.STOP,
  ]),
  [HELP_COMMAND.TOOLS]: Object.freeze([HELP_OPTION.NAME, HELP_OPTION.CAPABILITY]),
  [HELP_COMMAND.MODELS]: Object.freeze([]),
  [HELP_COMMAND.EXPERIENCE]: Object.freeze([]),
  [HELP_COMMAND.MEMORY]: Object.freeze([]),
  [HELP_COMMAND.RUNTIME]: Object.freeze([]),
  [HELP_COMMAND.CONTEXT]: Object.freeze([]),
  [HELP_COMMAND.ATTACHS]: Object.freeze([HELP_OPTION.ID, HELP_OPTION.SOURCE]),
  [HELP_COMMAND.ISOLATION]: Object.freeze([]),
});

export const HELP_COMMAND_NAMES = Object.freeze(Object.values(HELP_COMMAND));
