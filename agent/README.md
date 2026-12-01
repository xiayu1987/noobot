# noobot-agent

[中文](./README.zh-CN.md) | English

Noobot's independent ESM Agent runtime. Service hosts inject configuration, storage, events, plugins, and model execution capabilities through declared package boundaries.

## Install And Verify

```bash
cd agent
npm install
npm run check
npm run check:tools
npm run check:api
npm test
```

## Public Entry Points

The authoritative list is `package.json#exports`. Main public subpaths include:

- `noobot-agent/agent`
- `noobot-agent/bot`
- `noobot-agent/tools`
- `noobot-agent/model`
- `noobot-agent/event`
- `noobot-agent/tracking`
- `noobot-agent/session`
- `noobot-agent/attach`
- `noobot-agent/semantic-transfer`
- `noobot-agent/context`
- `noobot-agent/config`
- `noobot-agent/plugin`
- `noobot-agent/application`

Avoid deep-importing internal files.

## Accepted Run Context

The session facade's `getSessionRunContext({ userId, sessionId, turnScopeId,
dialogProcessId, persistenceScope })` validates the accepted turn against the canonical
session manifest and returns `{ startedAt, modelAlias, parentSessionId, sessionDir }`.
Initialization reads these authority facts without materializing message bodies or
loading historical checkpoints through a turn view.
Deleted sessions, missing turns and mismatched dialog identities are rejected.
`locateSessionScope` remains the host workspace route's location contract.

## Minimal Usage

```js
import { runAgentTurn } from "noobot-agent/agent";
```

## Host Adapters

- Logging: `setLoggerAdapter`, `getLoggerAdapter`
- Events: `setEventAdapter`, `getEventAdapter`
- File storage: `setFsAdapter`, `getFsAdapter`, `resetFsAdapter` from `@noobot/storage-engine/fs-adapter`
- Tool construction: `setToolBuilderAdapter`, `getToolBuilderAdapter`, `resetToolBuilderAdapter`

Provider configuration and request execution are not Agent adapters. `@noobot/model-protocol` owns model contracts and `@noobot/model-runtime` owns provider execution.

`@noobot/storage-protocol` owns storage contracts and `@noobot/storage-engine` owns durable files, journal transport, commits and snapshots. Session repositories supply domain adapters through these contracts. See the [storage engine](../storage-engine/README.md) for its public factories and dependency boundary.

## Environment

- `NOOBOT_GLOBAL_CONFIG_PATH`
- `AGENT_SYSTEM_PROMPT_PATH`

The workspace root is not an environment variable. It is resolved from the `workspace_root` global config field through `@noobot/path-resolver`.

## Plugin Policy

The Agent plugin host exposes the scoped `policy.patch(patch)` capability. Agent owns normalization and merge semantics; plugins declare policy intent only. See [Plugin Policy Contract](../docs/plugin-policy-contract.md) and [Plugin Protocol](../plugin-protocol/README.md).
