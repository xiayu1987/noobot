/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export default {
  modelRuntime: {
    anthropicPauseTurnMaxContinuations: {
      name: "Model runtime Anthropic pause turn max continuations",
      description:
        "Turn or attempt count threshold used by model runtime anthropic pause turn max continuations.",
    },
  },
  agent: {
    maxToolLoopTurns: {
      name: "Agent tool loop turn limit",
      description: "Maximum tool loop turns allowed in a single agent run.",
    },
    toolLoopLimitBufferTurns: {
      name: "Tool loop limit buffer turns",
      description: "Turn buffer reserved near the tool loop limit.",
    },
    phaseSummaryLoopTurns: {
      name: "Full phase summary loop turns",
      description: "Agent phase summary loop threshold for Full and custom scenarios.",
    },
    phaseSummaryTextLoopTurns: {
      name: "Text phase summary loop turns",
      description: "Agent phase summary loop threshold for the Text scenario.",
    },
    phaseSummaryProgrammingLoopTurns: {
      name: "Programming phase summary loop turns",
      description: "Agent phase summary loop threshold for the Programming scenario.",
    },
    taskCheckLoopTurns: {
      name: "Agent task check loop turns",
      description: "Turn or attempt count threshold used by agent task check loop turns.",
    },
    helpPromptLoopTurns: {
      name: "Agent help prompt loop turns",
      description: "Turn or attempt count threshold used by agent help prompt loop turns.",
    },
    toolFailureHelpCount: {
      name: "Tool failure help threshold",
      description: "Tool failure count that triggers a help prompt.",
    },
  },
  session: {
    mainModelHistoryRoundLimit: {
      name: "Session main model history round limit",
      description:
        "Turn or attempt count threshold used by session main model history round limit.",
    },
  },
  subTasks: {
    callMcpTaskMaxToolLoopTurns: {
      name: "Sub tasks call MCP task max tool loop turns",
      description:
        "Turn or attempt count threshold used by sub tasks call mcp task max tool loop turns.",
    },
    mcpTaskMaxTurns: {
      name: "Sub tasks MCP task max turns",
      description: "Turn or attempt count threshold used by sub tasks mcp task max turns.",
    },
  },
  capability: {
    miniRunnerMaxToolTurns: {
      name: "Capability mini runner max tool turns",
      description: "Turn or attempt count threshold used by capability mini runner max tool turns.",
    },
  },
  tools: {
    nativeTaskCleanupMaxRetries: {
      name: "Tools native task cleanup max retries",
      description: "Turn or attempt count threshold used by tools native task cleanup max retries.",
    },
    browserDevtoolsPortReadAttempts: {
      name: "Tools browser devtools port read attempts",
      description:
        "Turn or attempt count threshold used by tools browser devtools port read attempts.",
    },
  },
  transport: {
    turnLifecycleDeliveryMaxAttempts: {
      name: "Transport turn lifecycle delivery max attempts",
      description:
        "Turn or attempt count threshold used by transport turn lifecycle delivery max attempts.",
    },
  },
  client: {
    admissionMaxRetries: {
      name: "Client admission max retries",
      description: "Turn or attempt count threshold used by client admission max retries.",
    },
  },
  model: {
    maxTotalAttempts: {
      name: "Model invocation attempt limit",
      description:
        "Shared attempt budget for transport, mode negotiation and semantic recovery, including the initial request.",
    },
    transportMaxAttempts: {
      name: "Model transport attempt limit",
      description:
        "Total attempts allowed for model transport failures, including the initial request.",
    },
    generationMaxAttempts: {
      name: "Model media generation attempt limit",
      description:
        "Total attempts allowed for image or video generation, including the initial request.",
    },
    reasoningOnlyMaxAttempts: {
      name: "Reasoning-only maximum attempts",
      description: "Turn or attempt count threshold used by reasoning-only maximum attempts.",
    },
    emptyResponseMaxAttempts: {
      name: "Empty response maximum attempts",
      description: "Turn or attempt count threshold used by empty response maximum attempts.",
    },
    toolCallMismatchMaxAttempts: {
      name: "Tool call mismatch maximum attempts",
      description: "Turn or attempt count threshold used by tool call mismatch maximum attempts.",
    },
    diagnosticMaxAttempts: {
      name: "Model diagnostic request attempts",
      description:
        "Fixed constraint for model diagnostic request attempts; not editable at runtime.",
    },
  },
};
