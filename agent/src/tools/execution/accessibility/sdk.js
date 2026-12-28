/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function createAccessibilitySdk(
  call,
  { methods, selectorFields, eventNames, timeoutRange, isPlainObject },
) {
  const [minWaitMs, maxWaitMs] = timeoutRange;
  const fail = (code) => {
    throw Object.assign(new Error(code), { code });
  };
  const bind = (target, path, fn) => {
    const parts = path.split(".");
    const last = parts.pop();
    for (const part of parts) {
      if (!Object.hasOwn(target, part)) target[part] = {};
      target = target[part];
    }
    target[last] = fn;
  };
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const compileSelector = (selector) => {
    if (!isPlainObject(selector)) fail("INVALID_SELECTOR");
    const entries = Object.entries(selector);
    if (
      !entries.length ||
      !entries.every(
        ([key, value]) =>
          selectorFields.includes(key) && ["string", "number", "boolean"].includes(typeof value),
      )
    )
      fail("INVALID_SELECTOR");
    return (node) => entries.every(([key, value]) => node[key] === value);
  };
  const uniqueMatch = (nodes, matches) => {
    let found;
    for (const row of nodes) {
      if (!matches(row)) continue;
      if (found) fail("NODE_AMBIGUOUS");
      found = row;
    }
    return found;
  };
  const request = async (method, args, handle, nodeId) => {
    const payload = { method, args };
    if (handle !== undefined) payload.handle = handle;
    if (nodeId !== undefined) payload.nodeId = nodeId;
    const response = JSON.parse(await call(JSON.stringify(payload)));
    if (!response.ok) fail(response.error);
    return response.value;
  };
  const methodEntries = Object.entries(methods);
  const nodeMethods = methodEntries.filter(([, spec]) => spec.scope === "node");
  const pageMethods = methodEntries.filter(([, spec]) => spec.scope === "page");
  const node = (row, handle) => {
    const target = { info: () => clone(row) };
    for (const [name] of nodeMethods) {
      bind(target, name, (...args) => request(name, args, handle, row.id));
    }
    return Object.freeze(target);
  };
  const page = (result) => {
    const { handle, ...data } = result;
    const { nodes } = data;
    const target = {
      ...clone(data),
      find: (selector) => {
        const row = uniqueMatch(nodes, compileSelector(selector));
        if (!row) fail("NODE_NOT_FOUND");
        return node(row, handle);
      },
      findAll: (selector) =>
        nodes.filter(compileSelector(selector)).map((row) => node(row, handle)),
      exists: (selector) => nodes.some(compileSelector(selector)),
      info: () => clone(data),
      toJSON: () => clone(data),
    };
    for (const [name] of pageMethods) {
      bind(target, name, (...args) => request(name, args, handle));
    }
    return Object.freeze(target);
  };
  const android = {};
  for (const [name, spec] of methodEntries) {
    if (spec.scope === "node" || (spec.scope === "page" && !name.includes("."))) continue;
    bind(android, name, async (...args) => {
      if (name === "events.read" && args[0]?.eventTypes) {
        args[0] = {
          ...args[0],
          eventTypes: args[0].eventTypes.map((type) => {
            if (typeof type === "number") return type;
            if (!Object.hasOwn(eventNames, type)) fail("INVALID_EVENT_TYPE");
            return eventNames[type];
          }),
        };
      }
      if (spec.scope === "page") {
        const current = await android.snapshot();
        const parts = name.split(".");
        return current[parts[0]][parts[1]](...args);
      }
      const value = await request(name, args);
      return name === "snapshot" ? page(value) : value;
    });
  }
  android.find = async (selector) => (await android.snapshot()).find(selector);
  android.findAll = async (selector) => (await android.snapshot()).findAll(selector);
  android.exists = async (selector) => (await android.snapshot()).exists(selector);
  android.screenshot = async () => (await android.snapshot()).screenshot();
  android.waitFor = async (selector, options) => {
    const matches = compileSelector(selector);
    if (
      !options ||
      Object.keys(options).some((key) => key !== "timeoutMs") ||
      !Number.isInteger(options.timeoutMs) ||
      options.timeoutMs < minWaitMs ||
      options.timeoutMs > maxWaitMs
    )
      fail("INVALID_TIMEOUT");
    const deadline = Date.now() + options.timeoutMs;
    while (true) {
      const { nodes, handle } = await request("snapshot", []);
      const row = uniqueMatch(nodes, matches);
      if (row) return node(row, handle);
      const remaining = deadline - Date.now();
      if (remaining < minWaitMs) fail("WAIT_TIMEOUT");
      const { changed } = await request(
        "waitForChange",
        [{ timeoutMs: Math.min(remaining, maxWaitMs) }],
        handle,
      );
      if (!changed) fail("WAIT_TIMEOUT");
    }
  };
  return Object.freeze(android);
}
