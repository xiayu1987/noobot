# Noobot Hook Protocol

`@noobot/hook-protocol` is the single source of truth for Hook points, execution
semantics, registration, and results. Agent, Bot, Service, and plugins depend on
this package directly; none of them defines or aliases Hook points locally.

## Public API

```js
import {
  HOOK_POINT,
  HOOK_PROTOCOL_VERSION,
  HookExecutionError,
  createHookManager,
} from "@noobot/hook-protocol";

const hookManager = createHookManager({ defaultTimeoutMs: 3000 });

hookManager.on(
  HOOK_POINT.AGENT.BEFORE_LLM_CALL,
  async (context, { signal }) => {
    // Observe or mutate the context owned by this point.
  },
  { id: "example.before_llm_call", priority: 10, timeoutMs: 1000 },
);

const result = await hookManager.emit(HOOK_POINT.AGENT.BEFORE_LLM_CALL, context, {
  signal: parentSignal,
});
```

The Manager has one command surface: `on`, `once`, `off`, `clear`, `list`, and
`emit`. Every handler requires an ID that is unique within its point. Unknown
points and duplicate IDs are protocol violations and are rejected.

`emit` returns one result shape:

```js
{
  protocolVersion: 2,
  executed: true,
  point: "agent.before_llm_call",
  context,
  outcomes: [
    { handlerId, status, durationMs, value, error },
  ],
  failures: [],
}
```

There is no `run` alias and no `results` or `errors` result shape.

## Point Domains

- `HOOK_POINT.AGENT`: Agent context, model, tool, state, turn, and transfer lifecycle.
- `HOOK_POINT.BOT`: session orchestration and Agent dispatch lifecycle.
- `HOOK_POINT.SERVICE`: service-owned lifecycle such as session deletion.
- `HOOK_POINT.WORKFLOW`: workflow-owned execution lifecycle.

Point strings are namespaced (`agent.*`, `bot.*`, `service.*`, `workflow.*`).
Bare or historical point names are invalid and are not normalized.

Each point descriptor defines execution order and failure mode. Control points
use `fail_flow`; observer points use `continue`. Consumers do not implement a
second failure policy. Handler timeout and parent cancellation are exposed by
the invocation `signal`, and a failed control point throws `HookExecutionError`. Cancellation from the
parent invocation is not a hook failure: the runtime propagates the parent's abort reason unchanged,
does not call the hook error observer, and stops dispatching remaining serial handlers.
Cancellation policy belongs to each hook point descriptor. Terminal error and abort observers are
`detached`, so they can record the terminal fact after the parent execution signal has been cancelled.

### Tool call hooks

`agent.after_tool_call` reports the outcome (`success`) once per completed tool call.
`agent.tool_call_error` reports a recoverable invocation exception before completion;
it can precede `agent.after_tool_call` for the same call. Use only the completion
hook for outcome counters and use the error hook for diagnostics, not run termination.
`agent.llm_call_error` is also diagnostic. The run ends on `agent.after_turn`,
`agent.on_error`, `agent.on_abort`, or `agent.context_build_error` if context assembly fails before the turn.

`bot.before_agent_dispatch` and `workflow.node_agent_execute` own execution until their
handlers settle, including after cancellation or timeout (`drainOnAbort`). Handlers must
propagate the invocation signal and await child execution and terminal event delivery.
This keeps the enclosing operation alive through execution cleanup.

`bot.before_agent_dispatch` exposes `claimAgentDispatch({ owner, source }): Promise<boolean>`.
The owner must await a successful claim before starting model, tool, or child execution.
The first claim waits for the running lifecycle event to be delivered, including the
host's processing-start commit and publication; a failed delivery rejects the claim.
Subsequent claims return `false` and cannot replace the owner. Root Agent dispatch uses
the same claim contract. Lifecycle transitions return delivery promises and their
callers must await them; emitting a state change is not an acknowledgement of delivery.

### Session deletion hooks

`service.after_session_delete` receives the authoritative `deletedSessionIds`
and a workspace-scoped `deletionKey`. Handlers clean only their own storage and
complete without returning session ownership claims. The caller persists the ordered
handler IDs before dispatch, and replay requires those same registrations. The
protocol rejects one-shot registrations (`once`) at this point: consuming the
registration would make a retry of an unconfirmed cleanup impossible. A missing
handler fails dispatch before any planned handler runs.

Timeout or cancellation signals the active handler but does not acknowledge cleanup
or release the caller until that handler settles. A handler must await all its writes
and must not detach background cleanup. An incomplete cleanup fails the hook. Before
destroying the only ownership evidence for a target, handlers must make the pending
target recoverable from their own storage. The caller checkpoints the whole ordered
dispatch, not individual handlers. If any handler fails or the checkpoint is not
published, the next attempt starts at the first handler with the same `deletionKey` and
targets. A handler must therefore tolerate replay even when its previous call succeeded.

## Ownership Boundaries

The protocol package owns Manager behavior and point descriptors. Runtime
adapters own context construction, telemetry, and client event projection:

- `agent/src/extensions/hooks`: Agent runtime adapter.
- `agent/src/bot/hook`: Bot runtime adapter.
- `service/services/service-plugin-host.js`: Service registration host.

Runtime wiring uses only `runtime.hookManager` for Agent hooks and
`runtime.botHookManager` for Bot hooks. Plugin options remain under
`runConfig.plugins`; a Hook Manager never stores plugin configuration or
registration flags.
