/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { expect } from "@playwright/test";

export async function installPerformanceInputTiming(page) {
  await page.evaluate(() => {
    const clicks = new Map();
    const commands = new Map();
    const lifecycles = new Map();
    const lifecycleEvents = new Map();
    const observedSockets = new WeakSet();
    window.noobotPerformanceInputTiming = commands;
    window.noobotPerformanceLifecycleTiming = lifecycles;
    window.noobotPerformanceLifecycleEventTiming = lifecycleEvents;
    document.addEventListener(
      "click",
      (event) => {
        for (const selector of [".send-btn", ".stop-float-btn"]) {
          if (event.target.closest(selector)) {
            clicks.set(selector, { clickAtMs: performance.now(), eventAtMs: event.timeStamp });
          }
        }
      },
      true,
    );
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (!observedSockets.has(this)) {
        observedSockets.add(this);
        this.addEventListener("message", ({ data: frame, timeStamp }) => {
          const receivedAtMs = performance.now();
          if (typeof frame !== "string" || !frame.startsWith("{")) return;
          const envelope = JSON.parse(frame).data;
          if (envelope?.protocol?.family !== "turn.lifecycle") return;
          const { turnScopeId, eventType } = envelope.payload;
          if (!lifecycles.has(turnScopeId)) lifecycles.set(turnScopeId, new Map());
          const events = lifecycles.get(turnScopeId);
          if (!events.has(eventType)) {
            events.set(eventType, receivedAtMs);
            if (!lifecycleEvents.has(turnScopeId)) lifecycleEvents.set(turnScopeId, new Map());
            lifecycleEvents.get(turnScopeId).set(eventType, timeStamp);
          }
        });
      }
      const sentAtMs = performance.now();
      const result = send.call(this, data);
      if (typeof data !== "string" || !data.startsWith("{")) return result;
      const command = JSON.parse(data);
      if (!["turn.send", "turn.continue", "turn.stop"].includes(command.commandType)) return result;
      if (commands.has(command.commandId)) return result;
      const selector = command.commandType === "turn.stop" ? ".stop-float-btn" : ".send-btn";
      commands.set(command.commandId, {
        ...clicks.get(selector),
        sentAtMs,
        turnScopeId: command.identity.turnScopeId,
      });
      clicks.delete(selector);
      return result;
    };
  });
}

export async function readPerformanceInputTiming(page, commandId) {
  const timing = await page.evaluate((id) => {
    const input = window.noobotPerformanceInputTiming.get(id);
    if (!input) return input;
    const events = window.noobotPerformanceLifecycleTiming.get(input.turnScopeId);
    const eventTimes = window.noobotPerformanceLifecycleEventTiming.get(input.turnScopeId);
    return {
      ...input,
      lifecycleReceivedAtMs: Object.fromEntries(events || []),
      lifecycleEventAtMs: Object.fromEntries(eventTimes || []),
    };
  }, commandId);
  expect(timing?.clickAtMs, "browser must observe the real click").toBeGreaterThan(0);
  expect(timing.sentAtMs).toBeGreaterThanOrEqual(timing.clickAtMs);
  return {
    clock: "Browser performance.now; capture-phase click to WebSocket.send on the same page",
    ...timing,
    clickToCommandMs: timing.sentAtMs - timing.clickAtMs,
    eventToHandlerMs: timing.clickAtMs - timing.eventAtMs,
  };
}
