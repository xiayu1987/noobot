/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { text } from "@noobot/shared/value";

function normalizeStringArray(input = []) {
  return Array.isArray(input) ? input.map((item) => text(item)).filter(Boolean) : [];
}

function resolveServiceFilter(includeRefs = []) {
  const normalizedRefs = normalizeStringArray(includeRefs);
  const hasWildcard = normalizedRefs.includes("*");
  const endpointsByService = new Map();
  if (hasWildcard) return { endpointsByService, hasWildcard };
  for (const refItem of normalizedRefs) {
    const [serviceName, endpointName] = refItem.split(".");
    const normalizedServiceName = text(serviceName);
    const normalizedEndpointName = text(endpointName);
    if (!normalizedServiceName) continue;
    if (!normalizedEndpointName || normalizedEndpointName === "*") {
      endpointsByService.set(normalizedServiceName, null);
      continue;
    }
    if (endpointsByService.get(normalizedServiceName) === null) continue;
    if (!endpointsByService.has(normalizedServiceName))
      endpointsByService.set(normalizedServiceName, new Set());
    endpointsByService.get(normalizedServiceName).add(normalizedEndpointName);
  }
  return { endpointsByService, hasWildcard };
}

function* projectServiceEndpoints(serviceName, serviceConfig, selectedEndpoints) {
  const endpoints = serviceConfig?.endpoints || {};
  for (const endpointName of Object.keys(endpoints)) {
    if (selectedEndpoints && !selectedEndpoints.has(endpointName)) continue;
    const endpointCfg = endpoints[endpointName];
    yield {
      serviceName,
      endpointName,
      description: text(endpointCfg?.description),
      url: text(endpointCfg?.url),
      handler: text(serviceConfig?.handler),
      query_string_format: text(endpointCfg?.query_string_format),
      body_format: text(endpointCfg?.body_format),
      custom_param_format: text(endpointCfg?.custom_param_format),
    };
  }
}

export function resolveServices(effectiveConfig = {}, { includeRefs = [] } = {}) {
  const services = effectiveConfig?.services || {};
  const { endpointsByService, hasWildcard } = resolveServiceFilter(includeRefs);
  if (!hasWildcard && endpointsByService.size === 0) return [];
  const serviceEndpointList = [];
  for (const [serviceName, serviceConfig] of Object.entries(services)) {
    if (serviceConfig?.enabled === false) continue;
    if (!hasWildcard && !endpointsByService.has(serviceName)) continue;
    const selectedEndpoints = hasWildcard ? null : endpointsByService.get(serviceName);
    for (const endpoint of projectServiceEndpoints(serviceName, serviceConfig, selectedEndpoints))
      serviceEndpointList.push(endpoint);
  }
  return serviceEndpointList;
}
