/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { addAbortListener } from "node:events";
import { Framebuffer } from "./framebuffer.js";
import { connectRdpTransport } from "./transport/connect.js";
import { delegateRdpCredentials } from "./transport/delegate.js";
import { decodeDesktopPackets, bitmapUpdates } from "./transport/desktop-packets.js";
import { createMcsConnectInitial, decodeMcsConnectResponse } from "./protocol/mcs.js";
import {
  createErectDomainRequest,
  createAttachUserRequest,
  decodeAttachUserConfirm,
  createChannelJoinRequest,
  decodeChannelJoinConfirm,
  createSendDataRequest,
  decodeSendDataIndication,
} from "./protocol/channels.js";
import { createClientInfo, decodeLicenseStatus } from "./protocol/client-info.js";
import {
  decodeShareControl,
  decodeDemandActive,
  createConfirmActive,
  createFinalization,
  decodeShareData,
  createFullRefresh,
} from "./protocol/activation.js";
import {
  createGestureInput,
  createClickInput,
  createKeyInput,
  createSynchronizeInput,
  createUnicodePackets,
} from "./protocol/input.js";
import { decodeLogonNotification } from "./protocol/logon.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { isFunction } from "@noobot/shared/value";

async function receiveDesktopPackets({
  next,
  send,
  channelId,
  state,
  refreshAfterLogon,
  activated,
}) {
  for (;;) {
    const packet = await next();
    if (packet.fastPath) {
      applyFastPath(packet.fastPath, state);
      continue;
    }
    const data = decodeSendDataIndication(packet, channelId);
    if (data.length >= 4 && data.readUInt32LE() === 0x80) {
      acceptLicense(data, state);
      continue;
    }
    await receiveShare(data);
  }
  async function receiveShare(data) {
    for (const pdu of decodeShareControl(data)) {
      if (pdu.type === 1) {
        await activate(pdu);
        continue;
      }
      if (pdu.type === 6) throw new Error("Desktop deactivated; reconnect required");
      if (pdu.type !== 7 || !state.negotiation)
        throw new RangeError("Unexpected share control PDU");
      const update = decodeShareData(pdu.body, state.negotiation.shareId);
      state.receivedTypes.set(update.type, (state.receivedTypes.get(update.type) ?? 0) + 1);
      if (state.activatedAt !== undefined && state.frame.revision === 0)
        state.afterActivation.set(update.type, (state.afterActivation.get(update.type) ?? 0) + 1);
      await processDesktopShareUpdate(update, state, refreshAfterLogon, activated);
    }
  }
  async function activate(pdu) {
    if (!state.licensed || state.negotiation) throw new RangeError("Unexpected desktop activation");
    state.negotiation = decodeDemandActive(pdu.body);
    state.frame = new Framebuffer(state.negotiation.width, state.negotiation.height);
    await send(createConfirmActive(state.userId, state.negotiation));
    for (const packet of createFinalization(state.userId, state.negotiation.shareId, pdu.source))
      await send(packet);
  }
}

function acceptLicense(data, state) {
  if (state.licensed) throw new RangeError("Duplicate licensing status");
  decodeLicenseStatus(data);
  state.licensed = true;
}

function applyFastPath(bytes, state) {
  if (!state.negotiation) throw new RangeError("Fast-path before activation");
  for (const bitmap of bitmapUpdates(bytes)) {
    state.frame.applyBitmapUpdate(bitmap);
    state.graphicsTypes.set(1, (state.graphicsTypes.get(1) ?? 0) + 1);
  }
}

async function processDesktopShareUpdate(update, state, refreshAfterLogon, activated) {
  if (update.type === 31) return processSynchronization(update, state);
  if (update.type === 20) return processControlUpdate(update, state);
  if (update.type === 40) return processFinalization(update, state, activated);
  if (update.type === 2) return processGraphicsUpdate(update, state);
  if (update.type === 38) return processLogonUpdate(update, state, refreshAfterLogon);
  if (update.type === 47) return processServerError(update);
  if (![27, 34, 54, 55].includes(update.type)) throw new RangeError("Unnegotiated share data type");
}

function processSynchronization(update, state) {
  if (update.data.length !== 4 || update.data.readUInt16LE() !== 1)
    throw new RangeError("Invalid server synchronization");
  state.synchronized = true;
}

function processControlUpdate(update, state) {
  if (update.data.length !== 8) throw new RangeError("Invalid control PDU");
  const action = update.data.readUInt16LE();
  if (action === 4) state.cooperated = true;
  else if (action === 2) state.granted = true;
  else throw new RangeError("Unexpected server control action");
}

function processFinalization(update, state, activated) {
  if (!state.synchronized || !state.cooperated || !state.granted || update.data.length !== 8)
    throw new RangeError("Incomplete desktop finalization");
  state.activatedAt ??= performance.now();
  activated.resolve();
}

function processGraphicsUpdate(update, state) {
  if (update.data.length < 2) throw new RangeError("Truncated desktop update");
  const type = update.data.readUInt16LE();
  state.graphicsTypes.set(type, (state.graphicsTypes.get(type) ?? 0) + 1);
  if (type === 1) {
    state.frame.applyBitmapUpdate(update.data);
    return;
  }
  if (type === 3 && update.data.length === 4) return;
  throw new RangeError("Unnegotiated graphics update");
}

async function processLogonUpdate(update, state, refreshAfterLogon) {
  state.logonNotification = decodeLogonNotification(update.data);
  if (state.logonNotification.notificationType === 0xfffffffb)
    throw Object.assign(
      new Error("Windows requires session selection; no existing session was replaced"),
      { code: "ERR_RDP_SESSION_SELECTION_REQUIRED" },
    );
  if (state.logonSeen || ![0, 1].includes(state.logonNotification.infoType)) return;
  state.logonSeen = true;
  await refreshAfterLogon();
}

function processServerError(update) {
  if (update.data.length !== 4 || update.data.readUInt32LE() !== 0)
    throw Object.assign(new Error("RDP server reported an error"), {
      code: "ERR_RDP_SERVER",
    });
}

function createReceiveState(timeoutMs) {
  return {
    refreshCount: 0,
    startedAt: performance.now(),
    timeoutMs,
    licensed: false,
    synchronized: false,
    cooperated: false,
    granted: false,
    logonSeen: false,
    receivedTypes: new Map(),
    graphicsTypes: new Map(),
    afterActivation: new Map(),
  };
}
async function sendClientInfo(send, getCredentials, signal) {
  const info = createClientInfo(await getCredentials({ signal }));
  try {
    await send(info);
  } finally {
    info.fill(0);
  }
}
export async function connectDesktop({
  host,
  port,
  serverName = host,
  ca,
  certificateFingerprint256,
  requestedWidth = 1280,
  requestedHeight = 720,
  getCredentials,
  createContext,
  timeoutMs = TIME_THRESHOLDS.desktop.rdpConnectTimeoutMs,
  idleMs = 60000,
  signal,
}) {
  signal?.throwIfAborted();
  if (!isFunction(getCredentials)) throw new TypeError("Credential source required");
  for (const value of [timeoutMs, idleMs]) {
    if (!Number.isInteger(value) || value < 1 || value > 0x7fffffff)
      throw new RangeError("Invalid desktop deadline");
  }
  const initial = createMcsConnectInitial({ requestedWidth, requestedHeight });
  const lifetime = new AbortController();
  let stage = "transport";
  let socket, packets, userId, channelId;
  let idle;
  let pump;
  let socketClosed;
  const receiveState = createReceiveState(timeoutMs);
  const activated = Promise.withResolvers();

  void activated.promise.catch(stop);
  const onError = (error) => stop(error);
  function stop(reason = new Error("Desktop disconnected")) {
    if (lifetime.signal.aborted) return;
    clearTimeout(deadline);
    clearTimeout(idle);
    parent?.[Symbol.dispose]();
    lifetime.abort(reason);
    receiveState.frame?.close();
    activated.reject(reason);
    socket?.destroy();
  }
  const parent = signal && addAbortListener(signal, () => stop(signal.reason));
  const deadline = setTimeout(
    () => stop(new DOMException("Desktop connection timed out", "TimeoutError")),
    timeoutMs,
  );
  function touch() {
    lifetime.signal.throwIfAborted();
    clearTimeout(idle);
    idle = setTimeout(
      () => stop(new DOMException("Desktop session idle", "TimeoutError")),
      idleMs,
    ).unref();
  }
  async function write(bytes) {
    lifetime.signal.throwIfAborted();
    await new Promise((resolve, reject) =>
      socket.write(bytes, (error) => (error ? reject(error) : resolve())),
    );
    lifetime.signal.throwIfAborted();
  }
  async function next() {
    lifetime.signal.throwIfAborted();
    const item = await packets.next();
    lifetime.signal.throwIfAborted();
    if (item.done) throw new Error("RDP transport ended");
    return item.value;
  }
  async function send(bytes) {
    const packet = createSendDataRequest(userId, channelId, bytes);
    try {
      await write(packet);
    } finally {
      packet.fill(0);
    }
  }
  const input = createInputQueue({ touch, lifetime, stop, send });
  async function dispose(reason) {
    stop(reason);
    await input.drain();
    await pump;
    if (packets) await packets.return();
    await socketClosed;
    socket?.off("error", onError);
  }
  try {
    await establish();
    stage = "activation";
    receiveState.userId = userId;
    await startGraphics({
      receiveState,
      lifetime,
      stop,
      send,
      next,
      channelId,
      activated,
      startPump(task) {
        pump = task;
      },
      waitingForFrame() {
        stage = "first-frame";
      },
    });
    clearTimeout(deadline);
    touch();
    return desktopApi({ receiveState, lifetime, touch, sendInput: input.sendInput, dispose });
  } catch (error) {
    const failure = connectionFailure(error, stage, receiveState);
    await dispose(failure);
    throw failure;
  }
  async function establish() {
    socket = await connectRdpTransport({
      host,
      port,
      serverName,
      ca,
      certificateFingerprint256,
      timeoutMs,
      signal: lifetime.signal,
    });
    socketClosed = new Promise((resolve) => socket.once("close", resolve));
    socket.on("error", onError);
    socket.once("end", () => stop(new Error("RDP transport ended")));
    socket.once("close", () => stop(new Error("RDP transport closed")));
    stage = "delegation";
    await delegateDesktop(socket, {
      createContext,
      serverName,
      getCredentials,
      timeoutMs,
      signal: lifetime.signal,
    });
    stage = "mcs-connect";
    packets = decodeDesktopPackets(socket.iterator({ destroyOnReturn: false }));
    await write(initial);
    ({ globalChannelId: channelId } = decodeMcsConnectResponse(await next()));
    stage = "channel-join";
    userId = await joinChannels(write, next, channelId);
    stage = "client-info";
    await sendClientInfo(send, getCredentials, lifetime.signal);
  }
}

function createInputQueue({ touch, lifetime, stop, send }) {
  let pending = Promise.resolve();
  let queued = 0;
  function schedule(operation) {
    touch();
    if (queued >= 64)
      return Promise.reject(
        Object.assign(new Error("Desktop input busy"), { code: "ERR_DESKTOP_BUSY" }),
      );
    queued++;
    const result = pending.then(async () => {
      lifetime.signal.throwIfAborted();
      try {
        return await operation();
      } catch (error) {
        stop(error);
        throw error;
      }
    });
    pending = result.then(
      () => {
        queued--;
      },
      () => {
        queued--;
      },
    );
    return result;
  }
  async function sendInput(packets) {
    try {
      await schedule(async () => {
        for (const packet of packets) await send(packet);
      });
    } finally {
      for (const packet of packets) packet.fill(0);
    }
  }
  return { sendInput, drain: () => pending };
}
async function delegateDesktop(
  socket,
  { createContext, serverName, getCredentials, timeoutMs, signal },
) {
  const contextFactory =
    createContext ??
    (async ({ signal: providerSignal }) => {
      const { createNtlmContext } = await import("./security/ntlm-context.js");
      return createNtlmContext({ serverName, getCredentials, signal: providerSignal });
    });
  await delegateRdpCredentials(socket, {
    createContext: contextFactory,
    getCredentials,
    timeoutMs,
    signal,
  });
}
async function joinChannels(write, next, channelId) {
  await write(createErectDomainRequest());
  await write(createAttachUserRequest());
  const userId = decodeAttachUserConfirm(await next());
  for (const id of new Set([userId, channelId])) {
    await write(createChannelJoinRequest(userId, id));
    decodeChannelJoinConfirm(await next(), userId, id);
  }
  return userId;
}
async function startGraphics({
  receiveState,
  lifetime,
  stop,
  send,
  next,
  channelId,
  activated,
  startPump,
  waitingForFrame,
}) {
  const { userId, graphicsTypes } = receiveState;
  async function refresh() {
    await send(createFullRefresh(userId, receiveState.negotiation));
    receiveState.refreshCount++;
  }
  let refreshTimer;

  let logonRefreshSent = false;
  function scheduleRefresh(delay) {
    refreshTimer = setTimeout(requestRefresh, delay, delay);
  }
  async function requestRefresh(delay) {
    if (lifetime.signal.aborted || graphicsTypes.has(1) || frame.revision !== 0) return;
    try {
      await refresh();
      if (delay < 4000 && !lifetime.signal.aborted && !graphicsTypes.has(1))
        scheduleRefresh(delay * 2);
    } catch (error) {
      stop(error);
    }
  }
  async function refreshAfterLogon() {
    if (
      !receiveState.logonSeen ||
      logonRefreshSent ||
      !receiveState.refreshCount ||
      receiveState.frame.revision !== 0
    )
      return;
    logonRefreshSent = true;
    await refresh();
  }
  startPump(
    receiveDesktopPackets({
      next,
      send,
      channelId,
      state: receiveState,
      refreshAfterLogon,
      activated,
    }).catch(stop),
  );
  await activated.promise;
  const { frame, negotiation } = receiveState;
  await send(createSynchronizeInput(userId, negotiation.shareId));
  waitingForFrame();
  if (negotiation.refreshRect) {
    await refresh();

    await refreshAfterLogon();
    if (!lifetime.signal.aborted && !graphicsTypes.has(1)) scheduleRefresh(500);
  }
  try {
    await frame.waitForChange(0, { signal: lifetime.signal });
  } finally {
    clearTimeout(refreshTimer);
  }
  lifetime.signal.throwIfAborted();
}
function desktopApi({ receiveState, lifetime, touch, sendInput, dispose }) {
  const { frame, negotiation, userId } = receiveState;
  return Object.freeze({
    get state() {
      return lifetime.signal.aborted ? "closed" : "ready";
    },
    get width() {
      return frame.width;
    },
    get height() {
      return frame.height;
    },
    get revision() {
      return frame.revision;
    },
    capabilities: Object.freeze({
      capture: true,
      keyboard: true,
      pointer: true,
      move: true,
      scroll: true,
      drag: true,
      text: negotiation.unicodeInput,
      unicodeText: negotiation.unicodeInput,
    }),
    signal: lifetime.signal,
    recordActivity: touch,
    capture(options) {
      touch();
      if (options?.afterRevision !== undefined)
        return frame.captureAfter(options.afterRevision, options);
      if (options?.region) return frame.captureRegion(options.region, options);
      return frame.capture(options);
    },
    captureRegion(region, options) {
      touch();
      return frame.captureRegion(region, options);
    },
    waitForChange(revision, options) {
      touch();
      return frame.waitForChange(revision, options);
    },
    ...Object.fromEntries(
      ["move", "scroll", "drag"].map((name) => [
        name,
        (value) =>
          sendInput([
            createGestureInput({ userId, shareId: negotiation.shareId, name, value, frame }),
          ]),
      ]),
    ),
    click(options) {
      const packet = createClickInput(userId, negotiation.shareId, options, frame);
      return sendInput([packet]);
    },
    key(keys) {
      const packet = createKeyInput(userId, negotiation.shareId, keys);
      return sendInput([packet]);
    },
    type(text) {
      if (!negotiation.unicodeInput) throw new Error("Server has not advertised Unicode input");
      return sendInput(createUnicodePackets(userId, negotiation.shareId, text));
    },
    disconnect: dispose,
    [Symbol.asyncDispose]: dispose,
  });
}
function connectionFailure(error, stage, receiveState) {
  const { refreshCount, startedAt, timeoutMs, afterActivation, receivedTypes, graphicsTypes } =
    receiveState;
  const { frame, negotiation, activatedAt, logonNotification } = receiveState;
  const phase = ["tcp", "x224", "tls", "certificate"].includes(error.transportPhase)
    ? error.transportPhase
    : "configuration";
  let termination = stage === "transport" ? `${phase}-failed` : "transport-or-protocol";
  if (["TimeoutError", "AbortError"].includes(error.name)) termination = error.name;
  const reason =
    typeof error.code === "string" &&
    /^(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|EPIPE|CERT_HAS_EXPIRED|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|ERR_TLS_CERT_ALTNAME_INVALID|ERR_RDP_CERTIFICATE_PIN|ERR_RDP_CERTIFICATE_VALIDITY|ERR_RDP_SERVER_NAME|ERR_RDP_FINGERPRINT_FORMAT|ERR_RDP_SESSION_SELECTION_REQUIRED)$/.test(
      error.code,
    )
      ? error.code
      : termination;
  let message = `RDP desktop connection failed (${stage}: ${reason})`;
  if (stage === "first-frame" && reason === "TimeoutError") {
    let refresh = "unsupported";
    if (negotiation.refreshRect) refresh = refreshCount ? "sent" : "pending";
    message += ` bitmapUpdates=${graphicsTypes.get(1) ?? 0} revision=${frame.revision} refresh=${refresh}`;
    const activationMs = Math.round(activatedAt - startedAt);
    const waitMs = Math.round(performance.now() - activatedAt);
    const types = Array.from(afterActivation, ([type, count]) => `${type}:${count}`).join(",");
    message += ` timeoutMs=${timeoutMs} activationMs=${activationMs} waitMs=${waitMs} postActivation=${types || "none"}`;
    message += ` desktop=${frame.width}x${frame.height} refreshCount=${refreshCount}`;
    if (logonNotification) {
      const { infoType, notificationType } = logonNotification;
      message += ` logonInfo=${infoType}`;
      message += formatNotificationType(notificationType);
    }
  }
  const failure = Object.assign(new Error(message, { cause: error }), {
    code: error.code === "ERR_RDP_SESSION_SELECTION_REQUIRED" ? error.code : "ERR_RDP_DESKTOP",
    stage,
    desktop: frame && { width: frame.width, height: frame.height, revision: frame.revision },
    receivedTypes: Object.fromEntries(receivedTypes),
    graphicsTypes: Object.fromEntries(graphicsTypes),
    refreshRect: negotiation?.refreshRect,
    refreshRequested: refreshCount > 0,
    refreshCount,
    logonNotification,
    termination,
  });
  return failure;
}
function formatNotificationType(type) {
  return type === undefined ? "" : ` logonType=0x${type.toString(16).padStart(8, "0")}`;
}
