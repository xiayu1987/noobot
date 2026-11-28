/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  acknowledgeAuthorityEventDelivery as acknowledgeDelivery,
  decodeStoredAuthorityOutboxEvent,
  encodeStoredAuthorityOutboxEvent,
  listPendingAuthorityEvents as listPending,
  recordAuthorityEventDeliveryAttempt as recordAttempt,
} from "@noobot/event-protocol/outbox";

export function normalizeCommittedOutbox(events) {
  return events.map((event) =>
    decodeStoredAuthorityOutboxEvent(encodeStoredAuthorityOutboxEvent(event)),
  );
}

export function listPendingCommittedEvents(events, request) {
  const pendingIds = new Set(listPending(events, request).map(({ eventId }) => eventId));
  return normalizeCommittedOutbox(events.filter(({ eventId }) => pendingIds.has(eventId)));
}

function updateDelivery(events, request, apply) {
  const committed = normalizeCommittedOutbox(events);
  const result = apply(committed, request);
  return {
    ...result,
    outbox: result.outbox.map((event, index) => ({ ...event, ordinal: committed[index].ordinal })),
  };
}

export function recordCommittedDeliveryAttempt(events, request) {
  return updateDelivery(events, request, recordAttempt);
}

export function acknowledgeCommittedDelivery(events, request) {
  return updateDelivery(events, request, acknowledgeDelivery);
}
