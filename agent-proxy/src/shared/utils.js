/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { TRANSPORT_TRACE_PROTOCOL_KIND } from "./constants.js";
import { EVENT_FAMILY, validateProtocolEvent } from "@noobot/event-protocol";
import { MESSAGE_EVENT_WIRE_EVENT } from "@noobot/event-protocol/message-event";
import { text } from "@noobot/shared/value";
import { readWebSocketApiKey } from "@noobot/shared/websocket-auth";

const NON_MESSAGE_TRACE = Object.freeze({
  protocolKind: TRANSPORT_TRACE_PROTOCOL_KIND.NON_MESSAGE_EVENT,
  eventId: "",
  eventType: "",
  presentationMessageId: "",
  authoritativeSequence: 0,
  sessionId: "",
  turnScopeId: "",
  dialogProcessId: "",
});

function messageEventTraceFields(eventName, data) {
  if (eventName !== MESSAGE_EVENT_WIRE_EVENT) return NON_MESSAGE_TRACE;
  const validation = validateProtocolEvent(data);
  if (!validation.valid || validation.descriptor.family !== EVENT_FAMILY.MESSAGE_TIMELINE)
    return NON_MESSAGE_TRACE;
  const { identity, ordering, payload } = data;
  return {
    protocolKind: TRANSPORT_TRACE_PROTOCOL_KIND.MESSAGE_EVENT,
    eventId: identity.eventId,
    eventType: identity.eventType,
    presentationMessageId: text(payload.presentationMessageId),
    authoritativeSequence: ordering.sequence,
    sessionId: identity.sessionId,
    turnScopeId: text(identity.turnScopeId),
    dialogProcessId: text(payload.dialogProcessId),
  };
}

export function resolveMessageEventTrace(eventName = "", data = {}, transportSequence = 0) {
  const normalizedEventName = text(eventName);
  return {
    transportEvent: normalizedEventName,
    transportSequence: Number(transportSequence || 0),
    ...messageEventTraceFields(normalizedEventName, data),
  };
}

const CHANNEL_KEY_SEPARATOR = "::";
const CHANNEL_KEY_FIELDS = ["userId", "sessionId", "parentSessionId"];
const CHANNEL_KEY_REQUIRED_FIELDS = ["userId", "sessionId"];

function assertChannelKeyIdentity(identity, source) {
  for (const field of CHANNEL_KEY_REQUIRED_FIELDS) {
    if (!identity[field]) {
      throw new TypeError(`Agent-proxy channel key requires ${field}: ${source}`);
    }
  }
  return identity;
}

export function createChannelKey(identity = {}) {
  const normalized = Object.fromEntries(
    CHANNEL_KEY_FIELDS.map((field) => [field, text(identity?.[field])]),
  );
  assertChannelKeyIdentity(normalized, "createChannelKey");
  return CHANNEL_KEY_FIELDS.map((field) => normalized[field]).join(CHANNEL_KEY_SEPARATOR);
}

export function parseChannelKey(channelKey = "") {
  const parts = String(channelKey || "").split(CHANNEL_KEY_SEPARATOR);
  if (parts.length !== CHANNEL_KEY_FIELDS.length) {
    throw new TypeError(`Invalid agent-proxy channel key: ${channelKey}`);
  }
  const identity = Object.fromEntries(
    CHANNEL_KEY_FIELDS.map((field, index) => [field, parts[index].trim()]),
  );
  return Object.freeze(assertChannelKeyIdentity(identity, channelKey));
}

function parseRequestUrl(request) {
  if (typeof request?.url !== "string" || !request.url) {
    throw new TypeError("request URL required");
  }
  return new URL(request.url, "http://localhost");
}

export function parseRequestQuery(request) {
  const requestUrl = parseRequestUrl(request);
  return {
    pathname: requestUrl.pathname,
    apiKey: readWebSocketApiKey(request),
    locale: text(requestUrl.searchParams.get("locale")),
  };
}

export function parseRequestPathname(request) {
  return parseRequestUrl(request).pathname;
}

export function nowMs() {
  return Date.now();
}

export function buildFingerprint(payload = {}) {
  return JSON.stringify(payload || {});
}
