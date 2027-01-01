/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import {
  MODEL_PROVIDER_CONFIG_ACCESS,
  MODEL_PROVIDER_CONFIG_CONTRACT,
  MODEL_PROVIDER_DECLARATION_VISIBILITY,
} from "@noobot/model-protocol";
import { isPlainObject, isObjectLike } from "@noobot/shared/value";
import { EXECUTION_ISOLATION_MODE } from "@noobot/execution-isolation-protocol/modes";
import { PATH_POLICY_CONTRACT } from "@noobot/path-resolver/policy-defaults";
import { PARTITION_JOURNAL_LIMIT_FIELDS } from "@noobot/session-protocol/partition-journal-budget";
import {
  CONFIG_DOCUMENT_SCOPE,
  CONFIG_ITEM_TYPE,
  CONFIG_NODE_ACCESS,
  CONFIG_NODE_POLICY,
  CONFIG_PATH_REPRESENTATION,
} from "./repair.js";
import { SNAKE_TO_CANONICAL_KEY_MAP } from "../normalization/keys.js";
import { deepMerge, setConfigOwnProperty } from "../utils.js";
import { BUILTIN_SCENARIO_KEYS } from "../policy/scenario-policy.js";
import {
  CONTEXT_SECTION,
  MCP_SERVER_TYPE,
  PLUGIN_MODE,
  PREFERENCE_LANGUAGE,
  WEB_SEARCH_MODE,
} from "../enums.js";

export const CONFIG_STRUCTURE_KIND = Object.freeze({
  OBJECT: "object",
  COLLECTION: "collection",
  ARRAY: "array",
  STRING: "string",
  BOOLEAN: "boolean",
  INTEGER: "integer",
  NUMBER: "number",
});

const { USER_OPTIONAL, GLOBAL_ONLY } = CONFIG_NODE_POLICY;
const { BUILTIN, EXPLICIT } = CONFIG_ITEM_TYPE;
const { USER, SYSTEM } = CONFIG_NODE_ACCESS;

const SYSTEM_CONFIG_SCOPES = Object.freeze([CONFIG_DOCUMENT_SCOPE.GLOBAL]);

const builtin = (options = {}) => ({
  itemType: BUILTIN,
  access: SYSTEM,
  policy: USER_OPTIONAL,
  scopes: SYSTEM_CONFIG_SCOPES,
  ...options,
});

const builtinUser = (kind, options = {}) =>
  Object.freeze({ kind, itemType: BUILTIN, access: USER, ...options });

const field = (kind, options = {}) =>
  Object.freeze({ kind, itemType: EXPLICIT, access: USER, ...options });

const systemField = (kind, options = {}) =>
  Object.freeze({ kind, itemType: EXPLICIT, access: SYSTEM, ...options });

const string = (options) => field(CONFIG_STRUCTURE_KIND.STRING, options);
const boolean = (options) => field(CONFIG_STRUCTURE_KIND.BOOLEAN, options);
const integer = (options) => field(CONFIG_STRUCTURE_KIND.INTEGER, options);
const array = (options) => field(CONFIG_STRUCTURE_KIND.ARRAY, options);

const object = (fields, options = {}) =>
  Object.freeze({
    kind: CONFIG_STRUCTURE_KIND.OBJECT,
    itemType: EXPLICIT,
    access: USER,
    fields: Object.freeze(fields),
    additionalProperties: false,
    ...options,
  });

const collection = (entry, options = {}) =>
  Object.freeze({
    kind: CONFIG_STRUCTURE_KIND.COLLECTION,
    itemType: EXPLICIT,
    access: USER,
    entry,
    ...options,
  });

const modelReferenceCollection = (options = {}) =>
  collection(string({ nonEmpty: true, modelReference: "model" }), {
    modelReference: "model",
    ...options,
  });

export const CONFIG_STRUCTURE_PLACEHOLDER = "<entry>";

const GLOBAL_SCOPE_ONLY = Object.freeze([CONFIG_DOCUMENT_SCOPE.GLOBAL]);

const toolToggle = (fields = {}) =>
  object({ enabled: boolean(), ...fields }, { requiredFields: Object.freeze(["enabled"]) });

const PLUGIN_MODE_VALUES = Object.freeze(Object.values(PLUGIN_MODE));

const pluginMode = () => string({ nonEmpty: true, values: PLUGIN_MODE_VALUES });

const endpointStructure = object({
  description: string(),
  prompt: string(),
  custom_param_format: string(),
  url: string(),
  query_string_format: string(),
  body_format: string(),
});

const MODEL_PROVIDER_SYSTEM_SCOPES = SYSTEM_CONFIG_SCOPES;

function agentAccessForModelProviderField(spec) {
  if (spec.configAccess === MODEL_PROVIDER_CONFIG_ACCESS.USER) return USER;
  if (spec.configAccess === MODEL_PROVIDER_CONFIG_ACCESS.SYSTEM) return SYSTEM;
  throw new TypeError(`unsupported model provider config access: ${spec.configAccess}`);
}

function modelProviderConfigField(spec, inheritedAccess) {
  const access =
    spec.configAccess === undefined && inheritedAccess !== undefined
      ? inheritedAccess
      : agentAccessForModelProviderField(spec);
  return Object.freeze({
    ...spec,
    itemType: EXPLICIT,
    access,
    ...(access === USER ? {} : { scopes: MODEL_PROVIDER_SYSTEM_SCOPES }),
    ...(isPlainObject(spec.properties)
      ? {
          properties: Object.freeze(
            Object.fromEntries(
              Object.entries(spec.properties).map(([key, child]) => [
                key,
                modelProviderConfigField(child, access),
              ]),
            ),
          ),
        }
      : {}),
    ...(isPlainObject(spec.items) ? { items: modelProviderConfigField(spec.items, access) } : {}),
  });
}

export const MODEL_PROVIDER_AGENT_CONFIG_CONTRACT = Object.freeze({
  ...MODEL_PROVIDER_CONFIG_CONTRACT,
  agentConfigContract: "model_provider",
  properties: Object.freeze(
    Object.fromEntries(
      Object.entries(MODEL_PROVIDER_CONFIG_CONTRACT.properties).map(([field, spec]) => [
        field,
        modelProviderConfigField(spec),
      ]),
    ),
  ),
});

const MODEL_PROVIDER_STRUCTURE_REF = Object.freeze({
  kind: CONFIG_STRUCTURE_KIND.OBJECT,
  initialValue: Object.freeze({ is_custom: true }),
  itemType: EXPLICIT,
  access: USER,
  delegatedContract: MODEL_PROVIDER_AGENT_CONFIG_CONTRACT,
});

const SANDBOX_MOUNT_STRUCTURE = object({
  source: string({ nonEmpty: true }),
  target: string({ nonEmpty: true }),
  read_only: boolean(),
});

const CANONICAL_TO_PERSISTED_KEY_MAP = Object.fromEntries(
  Object.entries(SNAKE_TO_CANONICAL_KEY_MAP).map(([persisted, canonical]) => [
    canonical,
    persisted,
  ]),
);

function pathPolicyStructure(contract) {
  if (contract.kind === CONFIG_STRUCTURE_KIND.OBJECT) {
    return object(
      Object.fromEntries(
        Object.entries(contract.fields).map(([key, child]) => [
          CANONICAL_TO_PERSISTED_KEY_MAP[key] || key,
          pathPolicyStructure(child),
        ]),
      ),
    );
  }
  if (contract.kind === CONFIG_STRUCTURE_KIND.ARRAY) {
    return array({ item: pathPolicyStructure(contract.item) });
  }
  if (
    contract.kind === CONFIG_STRUCTURE_KIND.BOOLEAN ||
    contract.kind === CONFIG_STRUCTURE_KIND.STRING
  ) {
    return field(contract.kind, contract);
  }
  throw new TypeError("Unsupported path policy contract value");
}

const SECURITY_STRUCTURE = object(
  {
    trusted_directories: array({
      item: string({ nonEmpty: true }),
      policy: GLOBAL_ONLY,
    }),
    path_policy: Object.freeze({
      ...pathPolicyStructure(PATH_POLICY_CONTRACT),
      ...builtin({ scopes: GLOBAL_SCOPE_ONLY }),
    }),
    execution_isolation: object({
      mode: string({
        nonEmpty: true,
        values: Object.freeze(Object.values(EXECUTION_ISOLATION_MODE)),
      }),
      sandbox: object({
        provider: string(),
        scope: string(),
        container_name: string(),
        image: string({ labelKey: "docker_image" }),
        lock_wait_timeout_ms: integer({ minimum: 1, policy: GLOBAL_ONLY }),
        mounts: array({ item: SANDBOX_MOUNT_STRUCTURE }),
      }),
    }),
  },
  { policy: GLOBAL_ONLY, invalidValueIssue: "INVALID_SECURITY_CONFIG" },
);

const TOOLS_STRUCTURE = object({
  maxToolResultChars: integer({ minimum: 0 }),
  bindings: collection(
    object(
      { bindingName: string({ nonEmpty: true }) },
      {
        requiredFields: Object.freeze(["bindingName"]),
      },
    ),
    { autoRepair: false },
  ),
  read_file: toolToggle(),
  write_file: toolToggle(),
  list_skills: toolToggle(),
  call_service: toolToggle(),
  call_mcp_task: toolToggle({ maxToolLoopTurns: integer({ minimum: 1, policy: GLOBAL_ONLY }) }),
  switch_model: toolToggle(),
  user_interaction: toolToggle(),
  execute_script: object({ enabled: boolean() }, { policy: GLOBAL_ONLY }),
  execute_adb_shell: object({ enabled: boolean() }, { policy: GLOBAL_ONLY }),
  execute_android_accessibility: object({ enabled: boolean() }, { policy: GLOBAL_ONLY }),
  execute_native_script: toolToggle(),
  access_connector: toolToggle(),
  do_search_web: toolToggle({
    mode: string({ nonEmpty: true, values: Object.freeze(Object.values(WEB_SEARCH_MODE)) }),
    model_web_search: object({ model: string({ modelReference: "model" }) }),
    search_engine: object({
      prompt: string(),
      endpoints: object({ search: endpointStructure }),
    }),
  }),
  multimodal_gen_img: toolToggle(),
  multimodal_gen_vid: toolToggle(),
  help: toolToggle(),
});

const SCENARIO_ENTRY_STRUCTURE = object({
  model: string({ modelReference: "model" }),
  localizations: object(
    Object.fromEntries(
      Object.values(PREFERENCE_LANGUAGE).map((language) => [
        language,
        object({
          name: string({ nonEmpty: true }),
          description: string({ nonEmpty: true }),
        }),
      ]),
    ),
  ),
  tools: array({
    item: string(),
    declarationReference: "toolBindings.toolIds",
    referenceValues: true,
    wildcard: "*",
    preserveEmpty: true,
  }),
  context: array({
    item: string({ values: Object.freeze(["*", ...Object.values(CONTEXT_SECTION)]) }),
    preserveEmpty: true,
  }),
  services: array({
    item: string(),
    documentReference: "services",
    referenceChildren: "endpoints",
    wildcard: "*",
    preserveEmpty: true,
  }),
  mcpServers: array({
    item: string(),
    documentReference: "mcpServers",
    wildcard: "*",
    preserveEmpty: true,
  }),
});

const PLUGINS_STRUCTURE = object(
  {
    harness: object({
      enabled: boolean(),
      mode: pluginMode(),
      stepModels: modelReferenceCollection(),
    }),
    workflow: object({
      enabled: boolean(),
      mode: pluginMode(),
      semanticModel: string({ modelReference: "model" }),
      parallelNodeExecution: boolean({ policy: GLOBAL_ONLY }),
      timeoutMs: integer({ minimum: 1, policy: GLOBAL_ONLY }),
      maxAutoTransitions: integer({ minimum: 1, policy: GLOBAL_ONLY }),
      maxParallelNodeAgents: integer({ minimum: 1, policy: GLOBAL_ONLY }),
    }),
    character: object({
      enabled: boolean(),
      mode: pluginMode(),
      selectedCharacterAssetIds: array({
        item: string({ nonEmpty: true }),
        scopes: Object.freeze([CONFIG_DOCUMENT_SCOPE.USER]),
      }),
    }),
  },
  { additionalProperties: true },
);

const SERVICE_ENTRY_STRUCTURE = object(
  {
    enabled: boolean(),
    api_key: string(),
    handler: string({ nonEmpty: true }),
    prompt: string(),
    endpoints: collection(endpointStructure),
  },
  { requiredFields: Object.freeze(["handler", "endpoints"]) },
);

const MCP_SERVER_ENTRY_STRUCTURE = object(
  {
    type: string({ nonEmpty: true, values: Object.freeze(Object.values(MCP_SERVER_TYPE)) }),
    description: string(),
    prompt: string(),
    isActive: boolean(),
    name: string(),
    baseUrl: string({ nonEmpty: true }),
    headers: collection(string()),
  },
  { requiredFields: Object.freeze(["baseUrl", "type"]) },
);

export const CONFIG_STRUCTURE = object(
  {
    workspace_root: systemField(CONFIG_STRUCTURE_KIND.STRING, { policy: GLOBAL_ONLY }),
    workspace_template_path: systemField(CONFIG_STRUCTURE_KIND.STRING, { policy: GLOBAL_ONLY }),
    partitionSessionStorage: object(
      {
        journalLimits: object(
          Object.fromEntries(
            PARTITION_JOURNAL_LIMIT_FIELDS.map((key) => [
              key,
              integer({ minimum: key === "batchWaitMs" ? 0 : 1, maximum: Number.MAX_SAFE_INTEGER }),
            ]),
          ),
        ),
        maxJournals: integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
      },
      { access: SYSTEM, policy: GLOBAL_ONLY, autoRepair: false },
    ),
    super_admin: object(
      { user_id: string(), connect_code: string({ sensitive: true }) },
      {
        itemType: EXPLICIT,
        access: SYSTEM,
        policy: GLOBAL_ONLY,
        invalidValueIssue: "INVALID_SECURITY_CONFIG",
      },
    ),
    security: SECURITY_STRUCTURE,

    attachments: object(
      {
        max_file_count: integer({ minimum: 1 }),
        max_file_size_bytes: integer({ minimum: 1 }),
        max_total_size_bytes: integer({ minimum: 1 }),
        allowed_extensions: array({ item: string({ nonEmpty: true }) }),
      },
      builtin({ scopes: GLOBAL_SCOPE_ONLY }),
    ),
    desktop: object({ dependency_proxy_url: string() }, builtin({ scopes: GLOBAL_SCOPE_ONLY })),
    memory: object(
      { summarizeTimeoutMs: integer({ minimum: 1 }), postprocess_async: boolean() },
      builtin({ scopes: GLOBAL_SCOPE_ONLY }),
    ),
    context: object({}, builtin({ open: true })),
    default_provider: string({ nonEmpty: true, modelReference: "conversation" }),
    model_library_version: systemField(CONFIG_STRUCTURE_KIND.INTEGER, {
      minimum: 1,
      policy: USER_OPTIONAL,
    }),
    providers: collection(MODEL_PROVIDER_STRUCTURE_REF),
    multimodal: object({
      parsing: object({
        default_models: object({
          audio: string({ modelReference: "parse:audio" }),
          video: string({ modelReference: "parse:video" }),
          image: string({ modelReference: "parse:image" }),
          document: string({ modelReference: "parse:document" }),
        }),
      }),
      generation: object({
        default_models: object({
          image: string({ modelReference: "generate:image" }),
          video: string({ modelReference: "generate:video" }),
        }),
      }),
    }),
    tools: TOOLS_STRUCTURE,
    scenarios: object({
      default: string({
        nonEmpty: true,
        documentReference: "scenarios.definitions",
        referenceOptions: BUILTIN_SCENARIO_KEYS,
      }),
      definitions: collection(SCENARIO_ENTRY_STRUCTURE),
    }),
    plugins: PLUGINS_STRUCTURE,
    services: collection(SERVICE_ENTRY_STRUCTURE),
    mcp_servers: collection(MCP_SERVER_ENTRY_STRUCTURE, { preserveSubtreeKeys: true }),
    preferences: object({
      language: builtinUser(CONFIG_STRUCTURE_KIND.STRING, {
        nonEmpty: true,
        values: Object.freeze(Object.values(PREFERENCE_LANGUAGE)),
      }),
    }),
  },
  { additionalProperties: true },
);

const ALL_SCOPES = Object.freeze(Object.values(CONFIG_DOCUMENT_SCOPE));

export function structureAllowsScope(node = {}, scope = CONFIG_DOCUMENT_SCOPE.GLOBAL) {
  if (Array.isArray(node.scopes)) return node.scopes.includes(scope);
  if (node.policy === CONFIG_NODE_POLICY.GLOBAL_ONLY) {
    return scope === CONFIG_DOCUMENT_SCOPE.GLOBAL;
  }
  return ALL_SCOPES.includes(scope);
}

export function resolveConfigNodeSemantics(node = {}, scope = CONFIG_DOCUMENT_SCOPE.USER) {
  if (!Object.values(CONFIG_ITEM_TYPE).includes(node.itemType)) {
    throw new TypeError(`unsupported config item type: ${node.itemType}`);
  }
  if (!Object.values(CONFIG_NODE_ACCESS).includes(node.access)) {
    throw new TypeError(`unsupported config node access: ${node.access}`);
  }
  const allowedInScope = structureAllowsScope(node, scope);
  return Object.freeze({
    itemType: node.itemType,
    access: node.access,
    allowedInScope,
    userEditable: allowedInScope && node.access === CONFIG_NODE_ACCESS.USER,
  });
}

export function isConfigNodeUserEditable(node = {}, scope = CONFIG_DOCUMENT_SCOPE.USER) {
  return resolveConfigNodeSemantics(node, scope).userEditable;
}

export function isConfigNodeEditable(node = {}, scope = CONFIG_DOCUMENT_SCOPE.USER) {
  const semantics = resolveConfigNodeSemantics(node, scope);
  return (
    semantics.allowedInScope && (scope === CONFIG_DOCUMENT_SCOPE.GLOBAL || semantics.userEditable)
  );
}

function configKeyForRepresentation(key, representation) {
  return representation === CONFIG_PATH_REPRESENTATION.RUNTIME &&
    Object.hasOwn(SNAKE_TO_CANONICAL_KEY_MAP, key)
    ? SNAKE_TO_CANONICAL_KEY_MAP[key]
    : key;
}

function preservesSubtreeKeys(node) {
  return (
    node?.open === true || Boolean(node?.delegatedContract) || node?.preserveSubtreeKeys === true
  );
}

function childStructure(node, key) {
  if (!node || preservesSubtreeKeys(node)) return node;
  if (node.kind === CONFIG_STRUCTURE_KIND.COLLECTION) return node.entry;
  if (node.kind === CONFIG_STRUCTURE_KIND.ARRAY) return node.item;
  const field = Object.hasOwn(CANONICAL_TO_PERSISTED_KEY_MAP, key)
    ? CANONICAL_TO_PERSISTED_KEY_MAP[key]
    : key;
  return node.fields && Object.hasOwn(node.fields, field) ? node.fields[field] : undefined;
}

function normalizeNodeKeys(input, node) {
  if (Array.isArray(input)) {
    const itemNode = node?.kind === CONFIG_STRUCTURE_KIND.ARRAY ? node.item : undefined;
    return input.map((item) => normalizeNodeKeys(item, itemNode));
  }
  if (!isPlainObject(input)) return input;
  const fields = !preservesSubtreeKeys(node) && node?.fields;
  const out = {};
  for (const key of Object.keys(input)) {
    const target =
      fields && Object.hasOwn(fields, key)
        ? configKeyForRepresentation(key, CONFIG_PATH_REPRESENTATION.RUNTIME)
        : key;
    if (target !== key && Object.hasOwn(input, target)) {
      throw new TypeError(`Configuration defines both ${key} and ${target}`);
    }
    setConfigOwnProperty(out, target, normalizeNodeKeys(input[key], childStructure(node, key)));
  }
  return out;
}

export function normalizeKnownConfigKeys(input, path = []) {
  const node = Array.isArray(path)
    ? path.reduce(childStructure, CONFIG_STRUCTURE)
    : CONFIG_STRUCTURE;
  return normalizeNodeKeys(input, node);
}

function persistConfigFieldKey(entries, key) {
  const runtimeKey = configKeyForRepresentation(key, CONFIG_PATH_REPRESENTATION.RUNTIME);
  if (runtimeKey === key || !entries.has(runtimeKey)) return;
  if (entries.has(key)) {
    throw new TypeError(`Configuration defines both ${key} and ${runtimeKey}`);
  }
  entries.set(key, entries.get(runtimeKey));
  entries.delete(runtimeKey);
}

function persistedNodeValue(node, value) {
  if (node.kind === CONFIG_STRUCTURE_KIND.ARRAY && Array.isArray(value) && node.item) {
    return value.map((item) => persistedNodeValue(node.item, item));
  }
  if (!isPlainObject(value) || preservesSubtreeKeys(node)) return value;
  if (node.kind === CONFIG_STRUCTURE_KIND.COLLECTION) {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, persistedNodeValue(node.entry, child)]),
    );
  }
  if (node.kind !== CONFIG_STRUCTURE_KIND.OBJECT) return value;
  const entries = new Map(Object.entries(value));
  for (const [key, child] of Object.entries(node.fields)) {
    persistConfigFieldKey(entries, key);
    if (entries.has(key)) entries.set(key, persistedNodeValue(child, entries.get(key)));
  }
  return Object.fromEntries(entries);
}

export function toPersistedConfigDocument(document) {
  if (!isPlainObject(document)) throw new TypeError("config document root must be an object");
  return persistedNodeValue(CONFIG_STRUCTURE, document);
}

function cloneConfigValue(value) {
  switch (typeof value) {
    case "object":
    case "function":
    case "symbol":
      return structuredClone(value);
    default:
      return value;
  }
}

function projectConfigCollection(node, value, options) {
  if (!isPlainObject(value)) return undefined;
  const entries = [];
  for (const key of Object.keys(value)) {
    const child = projectConfigNode(node.entry, value[key], options);
    if (child !== undefined) entries.push([key, child]);
  }
  return Object.fromEntries(entries);
}

function projectConfigFields(node, value, options) {
  if (!isPlainObject(value)) return undefined;
  const entries = [];
  for (const key of Object.keys(node.fields)) {
    const representedKey = configKeyForRepresentation(key, options.representation);
    const child = projectConfigNode(node.fields[key], value[representedKey], options);
    if (child !== undefined) entries.push([representedKey, child]);
  }
  return Object.fromEntries(entries);
}

function projectConfigNode(node, value, options) {
  const { scope, access } = options;
  if (value === undefined) return undefined;
  const semantics = resolveConfigNodeSemantics(node, scope);
  if (!semantics.allowedInScope || (access && semantics.access !== access)) return undefined;
  if (node.autoRepair === false) return cloneConfigValue(value);
  if (node.delegatedContract) {
    return projectDelegatedContract(node.delegatedContract, value, options);
  }
  if (node.kind === CONFIG_STRUCTURE_KIND.COLLECTION) {
    return projectConfigCollection(node, value, options);
  }
  if (node.kind === CONFIG_STRUCTURE_KIND.OBJECT && node.fields && !node.open) {
    return projectConfigFields(node, value, options);
  }
  return cloneConfigValue(value);
}

function projectDelegatedContract(contract, value, options) {
  if (!isPlainObject(value)) return undefined;
  const properties =
    contract?.properties && typeof contract.properties === "object" ? contract.properties : {};
  const entries = [];
  for (const key of Object.keys(properties)) {
    const child = projectConfigNode(properties[key], value[key], options);
    if (child !== undefined) entries.push([key, child]);
  }
  return Object.fromEntries(entries);
}

export function projectConfigDocumentForAccess(
  document = {},
  {
    scope = CONFIG_DOCUMENT_SCOPE.USER,
    access = CONFIG_NODE_ACCESS.USER,
    representation = CONFIG_PATH_REPRESENTATION.PERSISTED,
  } = {},
) {
  if (!isPlainObject(document)) return {};
  if (!Object.values(CONFIG_NODE_ACCESS).includes(access)) {
    throw new TypeError(`unsupported config node access: ${access}`);
  }
  if (!Object.values(CONFIG_PATH_REPRESENTATION).includes(representation)) {
    throw new TypeError(`unsupported config path representation: ${representation}`);
  }
  return projectConfigNode(CONFIG_STRUCTURE, document, { scope, access, representation }) || {};
}

export function projectConfigDocumentForScope(
  document = {},
  { scope = CONFIG_DOCUMENT_SCOPE.USER } = {},
) {
  if (!Object.values(CONFIG_DOCUMENT_SCOPE).includes(scope)) {
    throw new TypeError(`unsupported config document scope: ${scope}`);
  }
  if (!isPlainObject(document)) return {};
  return (
    projectConfigNode(CONFIG_STRUCTURE, document, {
      scope,
      representation: CONFIG_PATH_REPRESENTATION.PERSISTED,
    }) || {}
  );
}

function projectProviderDeclaration(provider) {
  const declaration = {};
  if (!isPlainObject(provider)) return Object.freeze(declaration);
  for (const [field, contract] of Object.entries(MODEL_PROVIDER_AGENT_CONFIG_CONTRACT.properties)) {
    if (
      contract?.access !== SYSTEM ||
      contract.declarationVisibility !== MODEL_PROVIDER_DECLARATION_VISIBILITY.USER ||
      !Object.prototype.hasOwnProperty.call(provider, field)
    ) {
      continue;
    }
    declaration[field] = structuredClone(provider[field]);
  }
  return Object.freeze(declaration);
}

export function projectUserVisibleConfigDeclarations(document = {}) {
  const providers = document?.providers;
  const projectedProviders = Object.fromEntries(
    Object.entries(isPlainObject(providers) ? providers : {}).map(([providerId, provider]) => [
      providerId,
      projectProviderDeclaration(provider),
    ]),
  );
  return Object.freeze({
    providers: Object.freeze(projectedProviders),
    scenarios: Object.freeze({
      definitions: Object.freeze(
        Object.fromEntries(
          Object.keys(document.scenarios?.definitions || {}).map((key) => [key, {}]),
        ),
      ),
    }),
    services: Object.freeze(
      Object.fromEntries(
        Object.entries(document.services || {}).map(([key, service]) => [
          key,
          {
            endpoints: Object.fromEntries(
              Object.keys(service.endpoints || {}).map((name) => [name, {}]),
            ),
          },
        ]),
      ),
    ),
    mcpServers: Object.freeze(
      Object.fromEntries(Object.keys(document.mcpServers || {}).map((key) => [key, {}])),
    ),
  });
}

export function resolveConfigReferenceDocument(document = {}, declarations = {}) {
  return deepMerge(normalizeKnownConfigKeys(document), normalizeKnownConfigKeys(declarations));
}

export function resolveConfigSelectionOptions(node, { document, declarations } = {}) {
  const [sourcePath, sourceDocument] = node.declarationReference
    ? [node.declarationReference, declarations]
    : [node.documentReference, document];
  let source = sourceDocument;
  if (sourcePath) {
    for (const key of sourcePath.split("."))
      source = isPlainObject(source) ? source[key] : undefined;
  }
  let referenced = [];
  if (sourcePath && node.referenceValues && Array.isArray(source)) referenced = source;
  if (sourcePath && !node.referenceValues && isPlainObject(source))
    referenced = Object.keys(source);
  const children =
    node.referenceChildren && isPlainObject(source)
      ? Object.entries(source).flatMap(([key, entry]) => [
          `${key}.*`,
          ...Object.keys(entry?.[node.referenceChildren] || {}).map((child) => `${key}.${child}`),
        ])
      : [];
  return [
    ...new Set([
      ...(node.wildcard ? [node.wildcard] : []),
      ...(node.referenceOptions || []),
      ...referenced,
      ...children,
    ]),
  ];
}

function walkStructure(node, path, visit) {
  visit(node, path);
  if (node.kind === CONFIG_STRUCTURE_KIND.OBJECT && node.fields) {
    for (const [key, child] of Object.entries(node.fields)) {
      walkStructure(child, [...path, key], visit);
    }
  }
  if (node.kind === CONFIG_STRUCTURE_KIND.COLLECTION && node.entry) {
    walkStructure(node.entry, [...path, CONFIG_STRUCTURE_PLACEHOLDER], visit);
  }
}

const referenceDeclarations = new Map();

export function listStructureModelReferences({
  representation = CONFIG_PATH_REPRESENTATION.PERSISTED,
  pathRepresentation = representation,
} = {}) {
  for (const format of [representation, pathRepresentation]) {
    if (!Object.values(CONFIG_PATH_REPRESENTATION).includes(format)) {
      throw new TypeError(`unsupported config path representation: ${format}`);
    }
  }
  const cacheKey = `${representation}:${pathRepresentation}`;
  if (referenceDeclarations.has(cacheKey)) return referenceDeclarations.get(cacheKey);
  const references = [];
  walkStructure(CONFIG_STRUCTURE, [], (node, path) => {
    if (!node.modelReference || !path.length) return;
    const project = (format) =>
      Object.freeze(path.map((key) => configKeyForRepresentation(key, format)));
    const lookupPath = project(representation);
    references.push(
      Object.freeze({
        lookupPath,
        path: representation === pathRepresentation ? lookupPath : project(pathRepresentation),
        requirement: node.modelReference,
        nonEmpty: node.nonEmpty === true,
      }),
    );
  });
  referenceDeclarations.set(cacheKey, Object.freeze(references));
  return references;
}

function assertConfigStructure(node = CONFIG_STRUCTURE, path = []) {
  const where = path.length ? path.join(".") : "$";
  if (!isObjectLike(node) || typeof node.kind !== "string") {
    throw new TypeError(`config structure node is not declared at ${where}`);
  }
  if (!Object.values(CONFIG_STRUCTURE_KIND).includes(node.kind)) {
    throw new TypeError(`unsupported config structure kind at ${where}: ${node.kind}`);
  }
  if (node.kind === CONFIG_STRUCTURE_KIND.OBJECT && !node.delegatedContract && !node.open) {
    if (!isObjectLike(node.fields)) {
      throw new TypeError(`config structure object fields are required at ${where}`);
    }
    for (const [key, child] of Object.entries(node.fields)) {
      assertConfigStructure(child, [...path, key]);
    }
  }
  if (node.kind === CONFIG_STRUCTURE_KIND.COLLECTION) {
    if (!node.entry) throw new TypeError(`config collection entry is required at ${where}`);
    assertConfigStructure(node.entry, [...path, CONFIG_STRUCTURE_PLACEHOLDER]);
  }
  return node;
}

assertConfigStructure();
