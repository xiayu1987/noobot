/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { writeRuntimeEvent } from "@noobot/runtime-events";

export async function writeServiceRuntimeEvent(event, { serviceBotAccess } = {}) {
  const persist = () =>
    writeRuntimeEvent(event, {
      ...(event.persistenceScope
        ? {
            locationResolver: {
              locateSessionScope: (userId, sessionId) =>
                serviceBotAccess.session.locateSessionScope({
                  userId,
                  sessionId,
                  persistenceScope: event.persistenceScope,
                }),
            },
          }
        : {}),
    });
  return event.persistenceScope ? serviceBotAccess.runOperation(persist) : persist();
}
