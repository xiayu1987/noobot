/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { text } from "@noobot/shared/value";

export function projectPublicConnector(record = {}, runtimeStatus = {}, definition = {}) {
  return Object.freeze({
    connectorId: text(record.connectorId),
    name: text(record.name),
    instanceType: text(record.instanceType),
    type: text(definition.type),
    subType: text(definition.subType),
    operations: Object.freeze(
      (definition.operations || []).map((item) =>
        Object.freeze({
          name: text(item?.name),
          description: text(item?.description),
          inputSchema: Object.freeze(structuredClone(item?.inputSchema || {})),
        }),
      ),
    ),
    status: text(runtimeStatus.status || "disconnected") || "disconnected",
    ...(runtimeStatus.errorCode === undefined ? {} : { errorCode: runtimeStatus.errorCode }),
    statusMessage: text(runtimeStatus.statusMessage),
    ...(runtimeStatus.certificate && { pendingTrustKind: runtimeStatus.certificate.kind }),
    ...(runtimeStatus.trustError && { trustError: runtimeStatus.trustError }),
    connectedAt: text(runtimeStatus.connectedAt),
    createdAt: text(record.createdAt),
    updatedAt: text(record.updatedAt),
  });
}

export function projectSelectedConnectorContext(selectedConnectorIds = [], publicConnectors = []) {
  const selected = new Set(Array.isArray(selectedConnectorIds) ? selectedConnectorIds : []);
  return Object.freeze(
    (Array.isArray(publicConnectors) ? publicConnectors : [])
      .filter((item) => selected.has(item.connectorId))
      .map((item) =>
        Object.freeze({
          connector_id: text(item.connectorId),
          connector_name: text(item.name),
          connector_type: text(item.type),
          connector_sub_type: text(item.subType),
          connector_operations: Object.freeze(
            (item.operations || []).map((operation) =>
              Object.freeze({
                name: text(operation?.name),
                description: text(operation?.description),
                input_schema: Object.freeze(structuredClone(operation?.inputSchema || {})),
              }),
            ),
          ),
        }),
      ),
  );
}
