/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { openWindowsTarget, windowsProcessParents } from "./windows-job.js";
import { setTimeout as delay } from "node:timers/promises";

const pendingTrees = new Map();
const windowsProcesses = Object.freeze({
  snapshot: windowsProcessParents,
  open: openWindowsTarget,
});

function pinMember(tree, pid, parent) {
  const { handles, known, system, supervisorPid } = tree;
  if (pid === supervisorPid) throw new Error("Protected execution owner");
  const handle = system.open(pid);
  if (!handle) return false;
  const reused = known.has(pid) && handle.token !== known.get(pid);
  if (reused || (parent && handle.token < parent)) {
    handle.close();
    return false;
  }
  handles.set(pid, handle);
  known.set(pid, handle.token);
  return true;
}

async function discover(tree) {
  const { handles, known, system, controlTimeoutMs } = tree;
  const parents = await system.snapshot(controlTimeoutMs);
  const children = Map.groupBy(parents, ([, parent]) => parent);
  const discovered = new Map();
  const queue = new Set(known.keys());
  for (const pid of queue) {
    if (parents.has(pid) && !handles.has(pid) && !pinMember(tree, pid)) continue;
    collectChildren(tree, children.get(pid), pid, { queue, discovered });
  }
  if (!discovered.size) return;
  const confirmed = await system.snapshot(controlTimeoutMs);
  for (const [pid, parent] of discovered) {
    if (confirmed.get(pid) !== parent && handles.get(pid).alive())
      throw new Error("Execution ancestry changed");
  }
}

function collectChildren(tree, children, parent, { queue, discovered }) {
  if (!children) return;
  for (const [pid] of children) {
    if (queue.has(pid) || !pinMember(tree, pid, tree.known.get(parent))) continue;
    discovered.set(pid, parent);
    queue.add(pid);
  }
}

function terminateMember(handle) {
  if (!handle.alive()) return;
  try {
    handle.terminate();
  } catch (error) {
    if (handle.alive()) throw error;
  }
}

async function terminateTree(tree, settleMs) {
  let deadline;
  for (;;) {
    await discover(tree);
    tree.confirmed = new Map(tree.known);
    const alive = [...tree.handles.values()].filter((handle) => handle.alive());
    if (!alive.length) return;
    if (performance.now() >= tree.stopBy) throw new Error("Windows process stop deadline expired");
    if (deadline !== undefined && performance.now() >= deadline)
      throw new Error("Windows process tree did not exit after forced termination");
    for (const handle of alive) terminateMember(handle);
    deadline ??= performance.now() + settleMs;
    await delay(Math.min(10, Math.max(1, deadline - performance.now())));
  }
}

function pinRoot(tree, pid, resource) {
  if (resource) {
    tree.known.set(pid, resource.startToken);
    if (!pinMember(tree, pid)) throw new Error("Execution identity changed");
    return;
  }
  if (!tree.known.has(pid) && !pinMember(tree, pid)) tree.known.set(pid, null);
}

export async function forceStopWindowsTree(
  pid,
  { windowsProcessesImpl = windowsProcesses, settleMs, controlTimeoutMs, resource, supervisorPid },
) {
  const key = JSON.stringify([pid, resource?.startToken]);
  const known = new Map(pendingTrees.get(key));
  const tree = {
    system: windowsProcessesImpl,
    controlTimeoutMs,
    known,
    supervisorPid,
    handles: new Map(),
    stopBy: resource ? performance.now() + controlTimeoutMs : Infinity,
  };
  try {
    pinRoot(tree, pid, resource);
    await terminateTree(tree, settleMs);
    pendingTrees.delete(key);
    return [...known.keys()];
  } catch (error) {
    if (tree.confirmed) pendingTrees.set(key, tree.confirmed);
    throw error;
  } finally {
    for (const handle of tree.handles.values()) handle.close();
  }
}

export async function stopIdentifiedWindowsTree(resource, { timeoutMs, supervisorPid }) {
  if (resource.platform !== "win32" || process.platform !== "win32" || resource.jobId)
    throw new Error("Expected a Windows process tree without a job");
  const members = await forceStopWindowsTree(resource.pid, {
    resource,
    supervisorPid,
    controlTimeoutMs: timeoutMs,
    settleMs: timeoutMs,
  });
  return { resource, confirmedExited: true, confirmedAt: Date.now(), members };
}
