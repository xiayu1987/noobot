/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { text } from "@noobot/shared/value";

export const CONNECTOR_SELECTION_ERROR_CODE = Object.freeze({
  NOT_OWNED: "CONNECTOR_SELECTION_NOT_OWNED",
  INVALID: "CONNECTOR_SELECTION_INVALID",
});

export function requireConnectorSelection(ids) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id.trim())) {
    throw Object.assign(
      new TypeError("selectedConnectorIds must be an array of non-empty strings"),
      {
        code: CONNECTOR_SELECTION_ERROR_CODE.INVALID,
      },
    );
  }
  return ids;
}

export function requireConnectorList(connectors) {
  if (!Array.isArray(connectors)) throw new TypeError("Invalid connector catalog");
  return connectors;
}

export function normalizeSelectedConnectorIds(input = []) {
  if (!Array.isArray(input)) return Object.freeze([]);
  return Object.freeze([...new Set(input.map((value) => text(value)).filter(Boolean))]);
}

export function assertSelectedConnectorsOwned(selectedConnectorIds = [], connectors = []) {
  const normalizedIds = normalizeSelectedConnectorIds(selectedConnectorIds);
  const ownedIds = new Set(
    (Array.isArray(connectors) ? connectors : [])
      .map((item) => text(item?.connectorId))
      .filter(Boolean),
  );
  const unknownIds = normalizedIds.filter((connectorId) => !ownedIds.has(connectorId));
  if (unknownIds.length) {
    throw Object.assign(
      new TypeError(`selected connector is not owned by user: ${unknownIds.join(", ")}`),
      { code: CONNECTOR_SELECTION_ERROR_CODE.NOT_OWNED },
    );
  }
  return normalizedIds;
}
