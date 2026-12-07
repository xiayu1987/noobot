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
    const completion = new Map();
    window.noobotPerformanceCompletionTiming = completion;
    window.noobotPerformanceInputTiming = commands;
    window.noobotPerformanceLifecycleTiming = lifecycles;
    window.noobotPerformanceLifecycleEventTiming = lifecycleEvents;
    const startupWork = [];
    const startupObserver = new PerformanceObserver((list) => {
      startupWork.push(...list.getEntries());
    });
    startupObserver.observe({ entryTypes: ["longtask", "long-animation-frame"] });
    window.noobotPerformanceStartupWork = (fromMs, toMs) => {
      startupWork.push(...startupObserver.takeRecords());
      const overlaps = startupWork.filter(
        (entry) => entry.startTime < toMs && entry.startTime + entry.duration > fromMs,
      );
      startupWork.length = 0;
      return overlaps.map((entry) => ({
        type: entry.entryType,
        startMs: entry.startTime,
        durationMs: entry.duration,
        scripts: entry.scripts?.map((script) => ({
          invoker: script.invoker,
          sourceURL: script.sourceURL,
          sourceFunctionName: script.sourceFunctionName,
          durationMs: script.duration,
        })),
      }));
    };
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
    function observeCompletion(turnScopeId) {
      const timing = completion.get(turnScopeId);
      if (!timing) return;
      const visible = (element) => {
        const { width, height } = element.getBoundingClientRect();
        return width > 0 && height > 0 && getComputedStyle(element).visibility === "visible";
      };
      const check = () => {
        for (const stop of document.querySelectorAll(".stop-float-btn")) {
          if (visible(stop)) return;
        }
        for (const paragraph of document.querySelectorAll("p")) {
          if (!paragraph.textContent.includes(timing.marker) || !visible(paragraph)) continue;
          timing.visibleAtMs = performance.now();
          observer.disconnect();
          return;
        }
      };
      const observer = new MutationObserver(check);
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      queueMicrotask(check);
    }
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
            if (eventType === "turn.completed") observeCompletion(turnScopeId);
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
      if (selector === ".send-btn" && window.noobotPerformanceCompletionMarker) {
        completion.set(command.identity.turnScopeId, {
          marker: window.noobotPerformanceCompletionMarker,
        });
        delete window.noobotPerformanceCompletionMarker;
      }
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
      timeOriginEpochMs: performance.timeOrigin,
      lifecycleReceivedAtMs: Object.fromEntries(events || []),
      lifecycleEventAtMs: Object.fromEntries(eventTimes || []),
      startupWork: window.noobotPerformanceStartupWork(
        input.eventAtMs,
        events?.get("turn.processing_started"),
      ),
      completionVisibleAtMs: window.noobotPerformanceCompletionTiming.get(input.turnScopeId)
        ?.visibleAtMs,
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
