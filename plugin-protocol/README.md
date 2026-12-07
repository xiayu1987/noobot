# Noobot Plugin Protocol V2

`@noobot/plugin-protocol` is the single source of truth for Noobot plugin manifests,
surface activation, host ports, frontend extension points, and contribution validation.
Plugin discovery and module loading live in `@noobot/plugin-runtime`; Agent, Service, and
Frontend hosts own capability implementations and lifecycle event persistence.

## Contract

Each plugin has one discovery index named `manifest.json`. Indexed file format 1 is
versioned separately from activation protocol 2:

```json
{
  "manifestFormatVersion": 1,
  "protocolVersion": 2,
  "id": "example",
  "name": "Example",
  "version": "1.0.0",
  "enabledByDefault": true,
  "fragments": {
    "agent": "./manifest/agent.json",
    "requires": "./manifest/requirements.json",
    "runtimeParams": ["./manifest/runtime-params/execution.json"]
  }
}
```

- `agent`, `service` and `frontend` each reference an object with an `entry` and optional `contributes`.
- `requires` references the required host ports, permissions and authenticated routes (`{}` for none).
- `configuration` optionally references defaults, preferences and removed options.
  `booleanOptionGroups` declares closed option objects as maps of field names to boolean defaults.
  Migration preflight and host activation reject unknown fields and non-boolean values; activation
  fills omitted fields without replacing explicit `false`.
- `runtimeParams` optionally references ordered, nonempty arrays of parameter declarations. IDs
  and relationships are validated across the assembled arrays; fragments cannot override one another.
  For frontend plugins, quick settings' `retiredOptionPaths` also identify browser preference
  values to move to the canonical quick-setting key. The generated projection includes those
  definitions so the one-time migration can validate values before the browser connects.

Node consumers use `loadPluginManifest(pluginDir)` from `@noobot/plugin-protocol/manifest-node`.
It loads only listed regular JSON files inside the plugin, rejects duplicate, escaping or symbolic
references, and validates the complete manifest before returning it. `parsePluginManifest` validates
assembled in-memory values and stays usable without Node filesystem APIs.

Use `loadPluginManifestCatalog(pluginRootDir)` when a consumer requires a complete catalog. An
existing empty root is valid; an unavailable root or a duplicate plugin ID is not. Both catalog APIs
propagate the native filesystem error when the root cannot be scanned; its code may vary by platform.
ID uniqueness is checked before filtering by surface. `scanPluginManifests` preserves individual
manifest errors for runtime lifecycle diagnostics.

When upgrading an external plugin, move each old `entries[surface]` and `contributes[surface]`
into its corresponding surface fragment, move `requires` and optional `configuration` into their
own fragments, and move `contributes.runtimeParams` into ordered arrays. Replace the old inline root
with the index above and ship it with all referenced files. The host rejects inline files; upgrade
the plugin and host together. Keep parameter IDs, defaults and ordering unchanged to avoid changes
to the runtime parameter catalog. No user data migration is needed for the file-layout change.

Every declared surface entry exports only `activate(host, config, identity)`. The host projects
the immutable `{ id, name, version }` identity from the same manifest snapshot used to resolve
config and validate contributions. Plugins use that identity rather than rereading the manifest.
Activation returns:

```js
{
  protocolVersion: 2,
  pluginId: "example",
  surface: "agent",
  status: "activated",
  dispose() {}
}
```

The host validates every Hook registration, Hook emission, Service route binding, and
Frontend contribution against the same parsed Manifest. Handler ids are scoped by the
host. A plugin never receives an unrestricted HookManager or Express application.

Frontend component extension points declare their module boundary in the Manifest:

```json
{
  "id": "example-card",
  "point": "message.card.pre",
  "component": {
    "module": "./frontend/ExampleCard.vue",
    "export": "default"
  }
}
```

`plugin-protocol` owns whether an extension point is a component or provider.
`plugin-runtime` validates the generated loader against that declaration and resolves the
declared export. Frontend hosts materialize the loader in their UI framework. Plugin
activation entries do not import, wrap, or submit components themselves.

## Ownership

| Concern                                                  | Authoritative project          |
| -------------------------------------------------------- | ------------------------------ |
| Plugin manifest, activation, host ports, frontend points | `plugin-protocol`              |
| Hook point names and execution semantics                 | `hook-protocol`                |
| Discovery, strict loading, activation-result validation  | `plugin-runtime`               |
| Declared frontend component loader resolution            | `plugin-runtime`               |
| Agent context envelopes                                  | `context-protocol`             |
| Host capability implementations and lifecycle events     | Agent, Service, Frontend hosts |

There is no V1 translator, capability inference, alternate registration export, plugin
identity alias, or fallback plugin slot. Invalid enabled plugins fail closed.

## Verification

```bash
npm test -w @noobot/plugin-protocol
npm test -w @noobot/plugin-runtime
npm run check:plugin-protocol-boundary
npm run -w noobot-chat test:e2e:protocol -- --grep "PBE-027|PBE-028"
```

The browser cases verify real `plugin.activated` and `plugin.contribution_committed`
records in the session `runtime-events` store, including session, turn, dialog process,
surface, plugin id, and protocol version.
