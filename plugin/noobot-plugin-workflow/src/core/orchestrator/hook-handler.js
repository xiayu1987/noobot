/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { parseWorkflowSemantic } from "../../workflow/adapter.js";
import { resolveWorkflowLocaleFromContext } from "../i18n.js";
import { isWorkflowAbortError, throwIfWorkflowAborted } from "../hooks/runtime.js";
import { prepareWorkflowPlanningMessage } from "./planning-message.js";
import {
  buildWorkflowPlanningNodeSessions,
  resolveWorkflowRunIdentity,
} from "../workflow-run-identity.js";
import { handleWorkflowFailure } from "./failure-handler.js";
import { publishWorkflowResult } from "./result-publisher.js";
import { buildFinalWorkflowPayload } from "./payload-builder.js";
import { receiveWorkflowSource } from "./source-receiver.js";
import { runSemanticResolutionStage } from "./semantic-stage.js";
import { runWorkflowExecution } from "./execution-runner.js";
import {
  createBotDispatchHandled,
  createBotDispatchPass,
} from "@noobot/agent-transport-protocol/bot-dispatch";
import { createAgentTurnResult } from "@noobot/agent-transport-protocol/agent-turn-result";

export async function handleBeforeAgentDispatch({ hookManager, options, ctx, signal }) {
  const agentResult = createAgentTurnResult({
    output: "",
    traces: [],
    turnMessages: [],
    modelMessages: [],
    modelLoopRound: 0,
  });

  const { sourceText, skipped } = await receiveWorkflowSource({
    ctx,
    signal,
  });
  if (skipped) return createBotDispatchPass({ owner: "workflow" });

  const { workflowRunId } = resolveWorkflowRunIdentity(ctx);
  await ctx.claimAgentDispatch({ owner: "workflow", source: "workflow_before_agent_dispatch" });

  try {
    const { semanticText } = await runSemanticResolutionStage({
      options,
      ctx,
      signal,
      sourceText,
    });
    throwIfWorkflowAborted(signal);
    const semantic = parseWorkflowSemantic({
      semanticText,
      locale: resolveWorkflowLocaleFromContext(ctx),
    });
    const initialNodeStateSnapshot = await options.workflowNodeStateRepository.initialize({
      workflowRunId,
      planningNodeSessions: buildWorkflowPlanningNodeSessions({ workflowRunId, semantic }),
    });
    await prepareWorkflowPlanningMessage({
      options,
      ctx,
      agentResult,
      semanticText,
      semantic,
      workflowRunId,
      planningNodeSessions: initialNodeStateSnapshot.nodes,
    });

    const { execution, nodeAgentRuns, nodeStateSnapshot } = await runWorkflowExecution({
      hookManager,
      options,
      ctx,
      signal,
      semantic,
      workflowRunId,
    });
    const { workflowPayload, nodeTransferEnvelopes } = await buildFinalWorkflowPayload({
      workflowRunId,
      ctx,
      signal,
      semanticText,
      semantic,
      semanticPreviewChars: options.semanticPreviewChars,
      nodeAgentRuns,
      nodeStateSnapshot,
    });

    await publishWorkflowResult({
      options,
      ctx,
      agentResult,
      semanticText,
      workflowPayload,
      nodeTransferEnvelopes,
      execution,
    });
    return createBotDispatchHandled({ owner: "workflow", result: agentResult });
  } catch (error) {
    if (isWorkflowAbortError(error, signal)) {
      throw error;
    }
    return handleWorkflowFailure(error);
  }
}
