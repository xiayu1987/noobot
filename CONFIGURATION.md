# Configuration

[中文](./CONFIGURATION.zh-CN.md) | English

Based on latest examples:

- `service/config/global.config.example.json`
- `service/.env.example`

---

## 1) File Locations

| Scope               | Path                                        | Description                                |
| ------------------- | ------------------------------------------- | ------------------------------------------ |
| Global config       | `service/config/global.config.json`         | System-wide runtime config                 |
| Global example      | `service/config/global.config.example.json` | Latest reference template                  |
| User runtime config | `workspace/<userId>/config.json`            | Per-user effective config                  |
| System params       | `workspace/config-params.json`              | Placeholder values for all users           |
| User params         | `workspace/<userId>/config-params.json`     | Placeholder values for one user            |
| Env file            | `service/.env`                              | Backend env vars (example: `.env.example`) |

---

## 2) Environment Variables

| Key                                                                | Type         | Example               | Description                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------ | ------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                                                             | number       | `10061`               | Backend listen port                                                                                                                                                                                                                                    |
| `NOOBOT_WORKSPACE_ROOT`                                            | string(path) | `/abs/path/workspace` | Absolute workspace root injected by the startup topology (resolved from `workspace_root` in `service/config/global.config.json`). Runtime events write only under this root; a missing value is an error.                                              |
| `NOOBOT_SETUP_WORKSPACE_ROOT`                                      | string(path) | `../workspace`        | Non-interactive setup input for the initial `workspace_root`, relative to `service/`. Read only by the project launcher on first initialization; runtime processes never read it.                                                                      |
| `NOOBOT_RUNTIME_EVENT_STATE_LOG`                                   | boolean      | `true`                | Whether runtime-events records state session logs.                                                                                                                                                                                                     |
| `NOOBOT_RUNTIME_EVENT_MESSAGE_LOG`                                 | boolean      | `true`                | Whether runtime-events records message session logs.                                                                                                                                                                                                   |
| `NOOBOT_RUNTIME_EVENT_INTERACTION_LOG`                             | boolean      | `true`                | Whether runtime-events records interaction session logs.                                                                                                                                                                                               |
| `NOOBOT_RUNTIME_EVENT_TRANSPORT_LOG`                               | boolean      | `true`                | Whether runtime-events records transport session logs.                                                                                                                                                                                                 |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_LOG`                             | boolean      | `true`                | Whether runtime-events records agent-proxy session logs.                                                                                                                                                                                               |
| `NOOBOT_RUNTIME_EVENT_SYSTEM_LOG`                                  | boolean      | `true`                | Whether runtime-events records system session logs.                                                                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_LIFECYCLE_LOG`                      | boolean      | `true`                | Whether runtime-events records frontend lifecycle session logs.                                                                                                                                                                                        |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_HTTP_LOG`                        | boolean      | `true`                | Whether runtime-events records agent-proxy HTTP session logs.                                                                                                                                                                                          |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_WEBSOCKET_LOG`                   | boolean      | `true`                | Whether runtime-events records agent-proxy WebSocket session logs.                                                                                                                                                                                     |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_ROUTE_LOG`                       | boolean      | `true`                | Whether runtime-events records agent-proxy route session logs.                                                                                                                                                                                         |
| `NOOBOT_RUNTIME_EVENT_BACKEND_WEBSOCKET_LOG`                       | boolean      | `true`                | Whether runtime-events records backend WebSocket session logs.                                                                                                                                                                                         |
| `NOOBOT_RUNTIME_EVENT_BACKEND_LIFECYCLE_LOG`                       | boolean      | `true`                | Whether runtime-events records backend lifecycle session logs.                                                                                                                                                                                         |
| `NOOBOT_RUNTIME_EVENT_STATE_MACHINE_DEBUG`                         | boolean      | `false`               | Whether runtime-events records state-machine debug events.                                                                                                                                                                                             |
| `NOOBOT_RUNTIME_EVENT_RESEND_DEBUG`                                | boolean      | `false`               | Whether runtime-events records resend debug events.                                                                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_STOP_DEBUG`                                  | boolean      | `false`               | Whether runtime-events records stop debug events.                                                                                                                                                                                                      |
| `NOOBOT_RUNTIME_EVENT_SESSION_LOG_WS_DEBUG`                        | boolean      | `false`               | Whether runtime-events records session-log WebSocket self-diagnostics (`session-log-ws`). Delivered to the frontend policy; one switch for the backend log-ws, agent-proxy, and frontend log-channel console diagnostics.                              |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_STOP_CONTINUE_DEBUG`                | boolean      | `false`               | Whether runtime-events records frontend stop/continue debug events.                                                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_RECONNECT_TIMING_DEBUG`             | boolean      | `false`               | Whether runtime-events records frontend reconnect timing debug events.                                                                                                                                                                                 |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_THINKING_REPLAY_DEBUG`              | boolean      | `false`               | Whether runtime-events records frontend thinking-panel replay debug events.                                                                                                                                                                            |
| `NOOBOT_RUNTIME_EVENT_TIMELINE_PIPELINE_DEBUG`                     | boolean      | `false`               | Whether runtime-events records timeline pipeline debug events (backend only, not sent to the frontend).                                                                                                                                                |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_TOOL_LOG_WINDOW_DEBUG`              | boolean      | `false`               | Whether runtime-events records frontend tool log window debug events.                                                                                                                                                                                  |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_TERMINAL_RESOLUTION_DEBUG`          | boolean      | `false`               | Whether runtime-events records frontend terminal resolution debug events.                                                                                                                                                                              |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_ROUTE_DEBUG`                     | boolean      | `false`               | Whether runtime-events records agent-proxy route debug events.                                                                                                                                                                                         |
| `NOOBOT_RUNTIME_EVENT_WORKFLOW_DIAGNOSTICS_DEBUG`                  | boolean      | `false`               | Whether runtime-events records workflow diagnostics debug events.                                                                                                                                                                                      |
| `NOOBOT_RUNTIME_EVENT_CONTEXT_IDENTITY_DEBUG`                      | boolean      | `false`               | Whether runtime-events records persisted-message identity, Context assembly, model projection, and stopped-snapshot diagnostics.                                                                                                                       |
| `NOOBOT_RUNTIME_EVENT_AGENT_CONTEXT_DEBUG`                         | boolean      | `false`               | Whether runtime-events records `agent.context.*` diagnostics; also gates the execution-events bundle copy.                                                                                                                                             |
| `NOOBOT_RUNTIME_EVENT_AGENT_TRANSPORT_DEBUG`                       | boolean      | `false`               | Whether runtime-events records service agent-transport HTTP command diagnostics.                                                                                                                                                                       |
| `NOOBOT_RUNTIME_EVENT_AGENT_CONTEXT_PROTOCOL_DEBUG`                | boolean      | `false`               | Whether runtime-events records `agent.contextProtocol.*` diagnostics; also gates the execution-events bundle copy.                                                                                                                                     |
| `NOOBOT_RUNTIME_EVENT_MODEL_CONTEXT_TRACE_DEBUG`                   | boolean      | `false`               | Records `model_context_trace` stage summaries and provider invocation audit evidence to `events/debug-model-context-trace.jsonl`; also gates the execution-events bundle copy.                                                                         |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_STREAM_DELTA_DEBUG`                 | boolean      | `false`               | Whether runtime-events records frontend per-chunk diagnostics for live-only stream deltas (`llm_delta`/`activity_delta`) to the `stream-delta` debug file instead of `logs/transport.jsonl`; unrouted deltas still go to transport as warnings.        |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_TRANSPORT_DIAGNOSTICS_DEBUG`        | boolean      | `false`               | Whether runtime-events records frontend transport diagnostics (`transport-diagnostics`): WebSocket receive/receipt/reconnect evaluation and successful message-projection steps. Failed projection steps are always recorded to transport as warnings. |
| `NOOBOT_RUNTIME_EVENT_FILE_ACCESS_DEBUG`                           | boolean      | `false`               | Whether runtime-events records service host-file / file-crud access traces (`file-access`), keyed by the `x-noobot-file-trace-id` header.                                                                                                              |
| `NOOBOT_RUNTIME_EVENT_PLUGIN_RUN_CONFIG_DEBUG`                     | boolean      | `false`               | Whether runtime-events records the per-run normalized plugin configuration snapshot (`plugin-run-config`). Replaces `NOOBOT_PLUGIN_DEBUG`.                                                                                                             |
| `NOOBOT_RUNTIME_EVENT_SEMANTIC_TRANSFER_DEBUG`                     | boolean      | `false`               | Whether runtime-events records agent semantic-transfer execution logs on the session channel (`semantic-transfer`); the execution-events bundle keeps them regardless.                                                                                 |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_HTTP_TRACE_DEBUG`                | boolean      | `false`               | Whether runtime-events records agent-proxy HTTP request traces (`agent-proxy-http-trace`), keyed by the file trace id.                                                                                                                                 |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_TURN_RUNTIME_DIAGNOSTICS_DEBUG`     | boolean      | `false`               | Whether runtime-events records frontend turn-runtime diagnostics (`turn-runtime-diagnostics`).                                                                                                                                                         |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_PLUGIN_RUNTIME_DIAGNOSTICS_DEBUG`   | boolean      | `false`               | Whether runtime-events records frontend plugin-runtime diagnostics (`plugin-runtime-diagnostics`).                                                                                                                                                     |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_MESSAGE_MUTATION_DIAGNOSTICS_DEBUG` | boolean      | `false`               | Whether runtime-events records frontend message-mutation diagnostics (`message-mutation-diagnostics`).                                                                                                                                                 |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_EVENT_PROCESSING_TIMING_DEBUG`      | boolean      | `false`               | Whether runtime-events records per-event frontend processing timing (`event-processing-timing`): queue delay, synchronous dispatch and next-frame duration, all measured with the page's `performance.now()`.                                          |
| `NOOBOT_RUNTIME_EVENT_BACKEND_DELIVERY_TIMING_DEBUG`               | boolean      | `false`               | Whether runtime-events records backend delivery timing (`delivery-timing`): agent upstream queue wait / run duration summary per turn, and service WebSocket send callbacks slower than 20ms. When disabled, no timing is collected.                   |
| `NOOBOT_RUNTIME_EVENT_SESSION_TURN_FULL_DEBUG`                     | boolean      | `false`               | Whether the execution log records the full-turn `session_turn_full` snapshot event.                                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_MESSAGE_PERSISTENCE_SUCCESS_DEBUG`           | boolean      | `false`               | Whether the execution log records successful message persistence events (`assistant_message_saved`/`tool_message_saved`).                                                                                                                              |
| `NOOBOT_HOOK_RUNTIME_EVENTS_MODE`                                  | string       | `summary`             | Hook runtime-event detail level. `summary` records summaries only; `verbose`/`trace`/`debug`/`full`/`1`/`true`/`on`/`yes` record full hook payloads. Runtime and option overrides take precedence.                                                     |

Session log WebSocket:

- Endpoint: `/logs/ws` on the backend, usually reached by the frontend through `/api/logs/ws` and by agent-proxy through the backend upstream.
- Auth: reuses the existing API key WebSocket authentication.
- Storage: backend writes one directory per `sessionId`, and one JSONL file per category (`state`, `message`, `interaction`, `transport`, `agent-proxy`, `system`); debug logs are split by the top-level record field `debugType` into `debug-<debugType>.jsonl`. `debugType` is required for, and only allowed on, `category=debug`, must be registered in `RUNTIME_EVENTS_SESSION_LOG_DEBUG_TYPES`, and `level=debug` is only valid on the debug category; records violating this are rejected, never written to a fallback file.
- Main fields: `source`, `category`, `event`, `sessionId`, optional `dialogProcessId` / `turnScopeId`, and compact `data` payloads for state-machine, message-flow, frontend/backend interaction, and agent-proxy events.
- Control: frontend and agent-proxy only send events through the log WebSocket. Runtime-events is the single control point that decides whether to record by the specific business-type switches in `runtime-events-config.js`.
- Internal session log controls are grouped as `sessionLogControls.log.*` and `sessionLogControls.debug.*`. Flat control fields are not part of the protocol.

---

## 3) Global Config (`global.config.json`)

### 3.1 Core

| Key                       | Type         | Description                                     |
| ------------------------- | ------------ | ----------------------------------------------- |
| `workspace_root`          | string(path) | Workspace root directory                        |
| `workspace_template_path` | string(path) | Workspace asset package path (services, skills) |
| `default_provider`        | string       | Default model provider alias                    |
| `memory_max_items`        | number       | Short-memory item limit                         |
| `max_tool_loop_turns`     | number       | Max tool loop turns per request                 |
| `streaming`               | boolean      | Enable SSE streaming output                     |
| `run_timeout_ms`          | number       | Single run timeout (ms), e.g. `7200000`         |

### 3.2 Session

Model history is fixed by the agent runtime: it keeps the latest 5 `dialogProcessId/dialogId` rounds. There is no session history-window configuration.

The service requires the global-only `partitionSessionStorage` object. `maxJournals` limits resident journals across all workspaces served by the same session runtime; it is not a disk quota. `journalLimits` defines per-journal budgets. Size and validate the limits against a representative workspace before creating or migrating sessions. Published journals bind these limits. Startup automatically migrates older sessions before opening HTTP and WebSocket endpoints. A manual migration plan must use the service's active `journalLimits`. See the [example configuration](service/config/global.config.example.json) and the [upgrade procedure](docs/session-storage-architecture.md#41-切换执行入口).

### 3.3 Attachments

Global config only; user config cannot override these keys. Omitted keys use builtin defaults; invalid values are rejected.

| Key                                | Type     | Description                                |
| ---------------------------------- | -------- | ------------------------------------------ |
| `attachments.max_file_count`       | integer  | Max files per request (>= 1)               |
| `attachments.max_file_size_bytes`  | integer  | Max size per file (>= 1)                   |
| `attachments.max_total_size_bytes` | integer  | Max total upload size (>= 1)               |
| `attachments.allowed_extensions`   | string[] | Allowed suffix whitelist; empty allows all |

#### Multimodal Defaults

| Key                                          | Type   | Description                                 |
| -------------------------------------------- | ------ | ------------------------------------------- |
| `multimodal.parsing.default_models.audio`    | string | Default provider alias for audio parsing    |
| `multimodal.parsing.default_models.video`    | string | Default provider alias for video parsing    |
| `multimodal.parsing.default_models.image`    | string | Default provider alias for image parsing    |
| `multimodal.parsing.default_models.document` | string | Default provider alias for document parsing |
| `multimodal.generation.default_models.image` | string | Default provider alias for image generation |

Every referenced provider must explicitly declare the corresponding capability. A parse request containing modalities mapped to different defaults must provide `model_name` for one model that supports all of them.

### 3.4 Tools

> All tools support: `tools.<tool_name>.enabled`.

| Key                                                         | Type         | Description                                                                                                 |
| ----------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------- |
| `tools.read_file.enabled`                                   | boolean      | Enable file read tool                                                                                       |
| `tools.write_file.enabled`                                  | boolean      | Enable file write tool                                                                                      |
| `tools.list_skills.enabled`                                 | boolean      | Enable skill listing tool                                                                                   |
| `tools.call_service.enabled`                                | boolean      | Enable external service call tool                                                                           |
| `tools.call_mcp_task.enabled`                               | boolean      | Enable MCP task tool                                                                                        |
| `tools.switch_model.enabled`                                | boolean      | Enable model switch tool                                                                                    |
| `tools.user_interaction.enabled`                            | boolean      | Enable user interaction tool                                                                                |
| `tools.execute_native_script.enabled`                       | boolean      | Enable controlled Playwright, LibreOffice, FFmpeg and FFprobe execution (default `true`; user configurable) |
| `tools.execute_script.enabled`                              | boolean      | Enable script execution tool                                                                                |
| `tools.execute_script.script_timeout_ms`                    | number       | Script timeout                                                                                              |
| `security.trusted_directories`                              | string[]     | Trusted host directories used for file-tool risk classification; defaults to `["*"]`                        |
| `security.execution_isolation.mode`                         | enum         | `sandbox` isolates programmable workspace compute in Docker; fixed workspace file I/O stays host-controlled |
| `security.execution_isolation.sandbox.provider`             | enum         | Workspace sandbox provider (`docker`)                                                                       |
| `security.execution_isolation.sandbox.scope`                | enum         | Container scope (`user`)                                                                                    |
| `security.execution_isolation.sandbox.container_name`       | string       | Per-user workspace sandbox container base name                                                              |
| `security.execution_isolation.sandbox.image`                | string       | Docker image used by programmable workspace compute                                                         |
| `security.execution_isolation.sandbox.mounts`               | object[]     | Additional explicitly authorized host-to-container mounts                                                   |
| `security.execution_isolation.sandbox.mounts[].source`      | string(path) | Absolute host path; Linux, macOS, Windows drive, and UNC paths are supported                                |
| `security.execution_isolation.sandbox.mounts[].target`      | string(path) | Absolute container path outside the managed `/workspace` tree                                               |
| `security.execution_isolation.sandbox.mounts[].description` | string       | Optional mount description                                                                                  |
| `security.execution_isolation.sandbox.mounts[].read_only`   | boolean      | Mount read-only when `true`; defaults to writable to preserve the existing mount behavior                   |
| `security.execution_isolation.sandbox.lock_wait_timeout_ms` | number       | Queue timeout for calls sharing the same container; minimum `100` ms                                        |

`execute_native_script` injects controlled Playwright, LibreOffice, FFmpeg/FFprobe, declared-input, task-output, and user-interaction capabilities. Its unique file protocol is `files.input`, `files.readText`, `files.readJson`, `files.writeText`, `files.writeJson`, `output.file`, `output.tempFile`, and `output.directory`. Reads accept `input://`, `output://`, and `temp://` task paths; writes accept only `output://`. Capability wrappers resolve task paths internally. It does not expose imports, shell commands, environment variables, executable selection, or arbitrary host paths. Capability options are declared on each capability method, so the tool schema stays limited to `script_body`, `inputs`, `arguments`, and `riskLevel`. Browser navigation accepts HTTP(S) only, plus `data:`, `blob:`, and `about:` resources; hosts are not restricted to loopback. Outputs are persisted through semantic-transfer. This host-restricted mode is intended for trusted local/admin automation; it is not an operating-system security sandbox for hostile code.

`browser.newPage({ headed, profile })` resolves against a persistent Chromium profile owned by the agent process rather than a throwaway context. Each profile lives at `<profile root>/<user id>/<profile name>`, where the profile root comes from `NOOBOT_BROWSER_PROFILE_ROOT` (the desktop client points it at `<userData>/browser-profiles`) and otherwise falls back to `<base path>/runtime/browser-profiles`. The owning user id is injected by the agent and can never be supplied by the script; only `profile` is script-controlled and it is restricted to a traversal-safe name. Because a browser window must outlive the script that opened it, the window stays open after the script ends and is released only by `browser.closeProfile({ profile })` or by the user closing it. `headed: true` requires an active display session, and one profile cannot be opened in headed and headless mode at the same time.

A persistent profile is a deliberate widening of script isolation: cookies, `localStorage`, and `IndexedDB` written during a signed-in session survive across scripts, turns, and restarts, so any later script running as the same user can reach every login state accumulated in that profile. Profiles are isolated per user id and per profile name, and never per script or per turn. In headed mode the request filter is also relaxed so interactive sign-in through third-party identity providers and CDNs can complete. Use a dedicated profile name to keep unrelated credentials apart, and prefer the default headless mode when a script does not need a signed-in session. When the profile root falls back outside a desktop client and lands on a temporary directory, login state does not survive a restart.

`ui.waitForUser({ content, fields })` suspends the script until the user answers through the standard interaction channel, which is what makes a manual sign-in inside a headed browser possible. The script timeout clock is stopped while an answer is pending and resumes once every pending request is resolved, so human latency cannot trigger a timeout kill. A cancelled interaction fails the script.

Execution isolation is defined by the `@noobot/execution-isolation-protocol` workspace. Extra mounts are global-admin configuration only. Changing their source, target, or read-only state causes the managed Docker container to be recreated before the next script execution. Extra mounts do not widen file-tool authorization and cannot replace `/workspace`.

`security.trusted_directories` is global-admin configuration and affects risk classification only; it never grants file access. When omitted, its effective value is `["*"]`, so every host directory except the platform-protected roots and `security.path_policy.roles.super_admin.host.denied_roots` is trusted. When concrete absolute paths are configured, only those directories and their descendants are trusted. An empty array trusts no host directory. Relative entries and configurations that combine `"*"` with concrete paths are rejected by the path protocol. Protected or denied roots always remain untrusted, even if `"*"` or a parent directory is configured. Trusted host file reads/searches use workspace-equivalent risk, and trusted writes/patches use `medium` risk. Arbitrary host shell execution remains `critical` because a shell command cannot be confined to the listed directories by path classification alone.
| `tools.access_connector.enabled` | boolean | Enable connector access tool |
| `tools.max_output_chars` | number | Unified tool output cleaning/truncation length limit |
| `tools.multimodal_gen_img.enabled` | boolean | Enable image generation tool |
| `tools.multimodal_gen_vid.enabled` | boolean | Enable video generation tool |
| `tools.help.enabled` | boolean | Enable help tool |
| `tools.do_search_web.enabled` | boolean | Enable web search tool |
| `tools.do_search_web.mode` | enum | Search backend: `model_web_search` / `search_engine` |
| `tools.do_search_web.model_web_search.model` | string | Model alias/name used for model-side web search |
| `tools.do_search_web.search_engine.prompt` | string | Prompt injected for search-engine mode |
| `tools.do_search_web.search_engine.endpoints.search.url` | string(url) | Search endpoint URL (`${VAR_NAME}` supported) |
| `tools.do_search_web.search_engine.endpoints.search.query_string_format` | string | Search query-string template |
| `tools.do_search_web.search_engine.endpoints.search.body_format` | string | Search request-body template |
| `tools.do_search_web.search_engine.endpoints.search.custom_param_format` | string | Description of the custom endpoint parameter |

Large-context length defaults:

- Phase-summary character threshold: 350000
- Semantic-transfer direct threshold: 40000 chars
- Semantic-transfer tool-result inline threshold: 40000 chars
- Semantic-transfer tool-input overflow threshold: 40000 chars

Length thresholds are centralized in `@noobot/shared/length-thresholds` (`shared/length-thresholds.js`). Update that package export when changing character/byte/string-size limits.

Notes:

- If `security.execution_isolation.sandbox.mounts` is missing or empty, no extra mount is added.
- Every configured mount must provide both an absolute host `source` and an absolute container `target`.
- The global example does not add an extra project mount.

### 3.5 Scenarios

| Key                                       | Type   | Description                                                                                                      |
| ----------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------- |
| `scenarios.default`                       | string | Built-in or custom default scenario key; used when request does not set `config.scenario`                        |
| `scenarios.definitions.programming.model` | string | Default runtime model alias/name for the programming scenario (applied when request does not set `runtimeModel`) |
| `scenarios.definitions.text.model`        | string | Default runtime model alias/name for the text scenario (applied when request does not set `runtimeModel`)        |

Scenario definitions are system built-ins with three fixed scenarios:

- `full` (all-purpose, default): tools/context/services/mcp_servers are `["*"]`, meaning unrestricted by scenario.
- `programming`: fixed code-task policy with required coding tools, code context sections, and the `do_search_web` tool; configuration may override only `model`.
- `text`: fixed text-processing policy and tool/context selection; configuration may override only `model`.

Built-in names, descriptions and capability lists remain system-owned. The connection response includes `localizations.zh-CN` and `localizations.en-US`, each with `name` and `description`; the frontend selects the current language without reconnecting or maintaining scenario-specific translations. Top-level `name` and `description` are projections for the request language.

Global and user configuration may define custom scenario keys. Both languages must provide a non-empty name and description; incomplete custom definitions are excluded. User custom definitions replace global definitions with the same key (not field-by-field). An unknown default falls back to a valid global default or `full`. Custom scenarios may declare `model`, `tools`, `context`, `services`, and `mcp_servers` (runtime/API: `mcpServers`); they do not bypass existing authorization. Plugin configuration is returned separately as `plugins`, not inferred from scenario keys.

```json
{
  "scenarios": {
    "default": "review",
    "definitions": {
      "review": {
        "localizations": {
          "zh-CN": { "name": "审阅", "description": "审阅代码与变更" },
          "en-US": { "name": "Review", "description": "Review code and changes" }
        },
        "tools": ["read_file", "search"],
        "context": ["scenario", "system_runtime", "base_prompt"],
        "services": [],
        "mcp_servers": []
      }
    }
  }
}
```

### 3.5.1 Plugins

| Key                                      | Type    | Description                                                                                                   |
| ---------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------- |
| `plugins.<name>.enabled`                 | boolean | Plugin global switch. When `false`, plugin is hidden in frontend and disabled at runtime.                     |
| `plugins.<name>.mode`                    | enum    | Default runtime mode for this plugin. Currently `on` / `off` (`off` means enabled but not active by default). |
| `plugins.harness.stepModels.<purpose>`   | string  | Harness step-specific model alias (`planning` / `guidance` / `acceptance` / `default`).                       |
| `plugins.workflow.semanticModel`         | string  | Model alias/name used for workflow semantic processing.                                                       |
| `plugins.workflow.parallelNodeExecution` | boolean | Enable parallel execution for eligible workflow nodes.                                                        |

Current plugin defaults in repo:

- `plugins.harness.enabled = true`
- `plugins.harness.mode = "off"`
- `plugins.harness.stepModels = { planning, guidance, acceptance, default }` (use enabled model aliases from the active configuration)
- `plugins.workflow.enabled = true`
- `plugins.workflow.mode = "off"`
- `plugins.workflow.semanticModel = "<configured-model-alias>"`
- `plugins.workflow.parallelNodeExecution = true` in the global example

### 3.6 Providers (`providers.<alias>`)

Copy-ready current model entries are maintained in [`model-protocol/model-library/providers`](model-protocol/model-library/providers). Runtime capability checks still use only the provider entry copied into the active configuration.

| Key                                                                        | Type        | Description                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `providers.<alias>.enabled`                                                | boolean     | Enable this provider                                                                                                                                                                                                                                                                                                            |
| `providers.<alias>.used_for_conversation`                                  | boolean     | Can be used in chat                                                                                                                                                                                                                                                                                                             |
| `providers.<alias>.api_key`                                                | string      | API key (`${VAR_NAME}` supported)                                                                                                                                                                                                                                                                                               |
| `providers.<alias>.base_url`                                               | string(url) | Model API base URL                                                                                                                                                                                                                                                                                                              |
| `providers.<alias>.model`                                                  | string      | Model name                                                                                                                                                                                                                                                                                                                      |
| `providers.<alias>.reasoning_effort`                                       | string      | Normal-request reasoning level (defaults to `medium` in the library)                                                                                                                                                                                                                                                            |
| `providers.<alias>.tool_reasoning_effort`                                  | string      | Tool-call reasoning effort                                                                                                                                                                                                                                                                                                      |
| `providers.<alias>.reasoning_effort_options`                               | string[]    | Reasoning levels supported by this model, lowest first                                                                                                                                                                                                                                                                          |
| `providers.<alias>.reasoning_effort_parameter`                             | string      | Wire parameter carrying the reasoning level: `reasoning_effort`, `thinking_level`, or `enable_thinking`                                                                                                                                                                                                                         |
| `providers.<alias>.sampling_fields`                                        | string[]    | Sampling parameters to send: any of `temperature`, `top_p`, `top_k`, `min_p`, `frequency_penalty`, `presence_penalty`. Missing or `[]` sends none; a listed field without a value uses the built-in default; a listed field with a value sends that value. The settings form shows this as a "Send" checkbox next to each field |
| `providers.<alias>.temperature`                                            | number      | Sampling temperature, 0–2; built-in 0.7. The transport adapter enforces restrictions when reasoning is enabled                                                                                                                                                                                                                  |
| `providers.<alias>.top_p`                                                  | number      | Nucleus sampling, 0.01–1; built-in 1                                                                                                                                                                                                                                                                                            |
| `providers.<alias>.top_k`                                                  | integer     | Candidate token limit, 1–100; no built-in, sent only when listed and set                                                                                                                                                                                                                                                        |
| `providers.<alias>.min_p`                                                  | number      | Minimum probability threshold, 0–1; built-in 0                                                                                                                                                                                                                                                                                  |
| `providers.<alias>.frequency_penalty`                                      | number      | Frequency penalty, -2–2; built-in 0                                                                                                                                                                                                                                                                                             |
| `providers.<alias>.presence_penalty`                                       | number      | Presence penalty, -2–2; built-in 0                                                                                                                                                                                                                                                                                              |
| `providers.<alias>.max_tokens`                                             | number      | Max output tokens                                                                                                                                                                                                                                                                                                               |
| `providers.<alias>.description`                                            | string      | Provider description                                                                                                                                                                                                                                                                                                            |
| `providers.<alias>.multimodal_parsing.enabled`                             | boolean     | Multi-modal parsing enabled                                                                                                                                                                                                                                                                                                     |
| `providers.<alias>.multimodal_parsing.input_modalities`                    | string[]    | Explicit accepted inputs: `image`, `document`, `audio`, `video`                                                                                                                                                                                                                                                                 |
| `providers.<alias>.multimodal_generation.support_generation.enabled`       | boolean     | Multi-modal generation enabled                                                                                                                                                                                                                                                                                                  |
| `providers.<alias>.multimodal_generation.support_generation.support_scope` | string[]    | e.g. `["image"]`                                                                                                                                                                                                                                                                                                                |
| `providers.<alias>.multimodal_generation.support_generation.api_type`      | enum        | Required when generation is on; native API type defined by [`MODEL_GENERATION_API_TYPE`](model-protocol/src/model/model-capabilities.js). See [native API mappings](docs/model-generation.md)                                                                                                                                   |

### 3.7 MCP Servers (`mcp_servers.<name>`)

| Key                              | Type        | Description                                   |
| -------------------------------- | ----------- | --------------------------------------------- |
| `mcp_servers.<name>.type`        | enum        | `sse` / `streamableHttp`                      |
| `mcp_servers.<name>.description` | string      | Service description                           |
| `mcp_servers.<name>.prompt`      | string      | MCP prompt text (injected into system prompt) |
| `mcp_servers.<name>.isActive`    | boolean     | Enable this MCP service                       |
| `mcp_servers.<name>.name`        | string      | Display name                                  |
| `mcp_servers.<name>.baseUrl`     | string(url) | MCP endpoint                                  |
| `mcp_servers.<name>.headers`     | object      | Request headers (`${VAR_NAME}` supported)     |

The global example ships two MCP presets: the DashScope weather service (`market_cmgjmcp`, active) and Floo (`mcp_servers.floo`, inactive by default). Floo lets an agent build and run production web apps, with hosting, Postgres, auth, scheduled jobs and storage managed through MCP. To enable it, set the `FLOO_KEY` config parameter (or environment variable) to your Floo API key and set `mcp_servers.floo.isActive` to `true`; it connects to `https://api.getfloo.com/mcp` over Streamable HTTP with a `Bearer ${FLOO_KEY}` header. See the [Floo MCP docs](https://getfloo.com/docs/guides/mcp).

### 3.8 Super Admin

| Key                        | Type   | Description              |
| -------------------------- | ------ | ------------------------ |
| `super_admin.user_id`      | string | Super admin user id      |
| `super_admin.connect_code` | string | Super admin connect code |

---

## 4) User Config (`workspace/<userId>/config.json`)

User config overrides only fields permitted by `@noobot/agent-config-protocol`. System-owned fields are removed from user documents during repair.

| Section                | Description                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `default_provider`     | User default provider                                                                                      |
| `tools`                | User tool switches/options allowed by the protocol; execution and orchestration limits remain system-owned |
| `scenarios`            | Default scenario, built-in model overrides, and bilingual custom definitions (see §3.5)                    |
| `plugins`              | User plugin default/enable override                                                                        |
| `providers`            | User provider override                                                                                     |
| `services`             | User external service definitions (see §4.1)                                                               |
| `mcp_servers`          | User MCP override                                                                                          |
| `preferences`          | User preferences (e.g. `language`)                                                                         |
| `preferences.language` | string                                                                                                     | UI/interaction language, e.g. `zh-CN` / `en-US` |

### 4.1 External Services (`services.<name>`)

User-level external service definitions for `call_service` tool.

| Key                                                      | Type        | Description                                              |
| -------------------------------------------------------- | ----------- | -------------------------------------------------------- |
| `services.<name>.enabled`                                | boolean     | Enable this service                                      |
| `services.<name>.api_key`                                | string      | Service API key (optional)                               |
| `services.<name>.handler`                                | string      | Handler name                                             |
| `services.<name>.prompt`                                 | string      | Service-level prompt text (injected into system prompt)  |
| `services.<name>.endpoints.<epName>.description`         | string      | Endpoint description                                     |
| `services.<name>.endpoints.<epName>.prompt`              | string      | Endpoint-level prompt text (injected into system prompt) |
| `services.<name>.endpoints.<epName>.url`                 | string(url) | Endpoint URL (`${VAR_NAME}` supported)                   |
| `services.<name>.endpoints.<epName>.query_string_format` | string      | Query string template                                    |
| `services.<name>.endpoints.<epName>.body_format`         | string      | Request body template                                    |
| `services.<name>.endpoints.<epName>.custom_param_format` | string      | Custom param template                                    |

Current defaults in repo:

- `weather_service`: weather query via `wttr.in`

Web search is provided by the `do_search_web` tool, not by an external service.

### 4.2 Plugins (`plugins.<name>`)

| Key                      | Type    | Description                                      |
| ------------------------ | ------- | ------------------------------------------------ |
| `plugins.<name>.enabled` | boolean | User-level plugin switch override.               |
| `plugins.<name>.mode`    | enum    | User-level default mode override (`on` / `off`). |

---

## 5) Placeholder Resolution (`${VAR_NAME}`)

| Source        | Path                                    |
| ------------- | --------------------------------------- |
| User params   | `workspace/<userId>/config-params.json` |
| System params | `workspace/config-params.json`          |
| Environment   | process env                             |

Resolution uses the first non-empty value in the order above, then the built-in model address default. An omitted or empty `*_API_ADDRESS` parameter therefore uses its default endpoint; an explicitly configured address (including a proxy or regional endpoint) takes precedence. API keys have no default. Native generation interfaces use separate address parameters so they do not share incompatible URL prefixes.

Built-in parameter metadata, default addresses and Chinese/English descriptions are maintained in `agent-config-protocol/src/normalization/builtin-config-params.json`; defaults are resolved at read time and are not copied into parameter values. Custom parameter descriptions remain in `config-params.json`.

While the service is running, edit system parameters through Settings. Save confirms the disk write; the saved revision takes effect once the runtime can switch safely. If another save wins, reload before editing the new revision. Activation status covers only the latest saved revision in the current service process. To edit `workspace/config-params.json` directly, stop the service first and start it after editing.

The desktop setup form separates **System parameters** and **Custom parameters**. System parameters are divided into model parameters, filtered by supplier, and other built-in parameters. If the default model's API key is empty, setup opens the system tab with that model's supplier selected. Parameter help follows the selected interface language; empty address inputs show their default address as a placeholder.

Example:

```json
{ "api_key": "${MODEL_API_KEY}" }
```

---

## 6) Automatic Repair

`@noobot/agent-config-protocol` is the single repair contract for global config, the default-user config, and user configs.

- Server startup repairs all three scopes; desktop startup repairs bundled/runtime config before use.
- Missing defaulted nodes are generated from the protocol structure, global `baseValues`, and the model catalog. User configs are created from an empty document through the same repair.
- Valid user values are preserved. Invalid values reset to the protocol default when one exists; invalid optional values are removed.
- Unsupported nodes and system-owned nodes in user documents are removed.
- Configuration repair preserves existing provider aliases and validates their fields against the provider contract. Model library upgrades remove retired built-in aliases and preserve custom providers. References to removed aliases keep their configured values and are reported as missing.
- Invalid JSON is moved to an `.invalid-<timestamp>.json` backup before a repaired document is written.
- Protocol migration and repair happen through the same pipeline; runtime consumers do not maintain alternate config shapes.

Restart with `./start.sh` after manual server-side changes so startup repair and effective configuration are applied.

The model library sets both reasoning fields to `medium` by default, falling back to the first model-supported option when `medium` is unavailable. Runtime requests use `low` when a field is missing, or the first supported option when `low` is unavailable. Adapters translate the canonical setting to provider-specific request parameters.
