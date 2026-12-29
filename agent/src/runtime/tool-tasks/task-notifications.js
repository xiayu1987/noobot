/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createConnection, createServer } from "node:net";
import { taskNotificationPath } from "@noobot/platform-compatibility/process";

const channels = new Map();
const observers = new Map();

async function listenForSessionRefresh(refresh) {
  const notificationId = randomUUID();
  const clients = new Set();
  const server = createServer((socket) => {
    socket.unref();
    clients.add(socket);
    socket.once("close", () => clients.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.once("data", () => {
      socket.destroy();
      void refresh();
    });
  });
  try {
    server.listen(taskNotificationPath(notificationId));
    await once(server, "listening");
    server.on("error", (error) => process.emitWarning(error));
    server.unref();
    return {
      notificationId,
      close() {
        server.close();
        for (const client of clients) client.destroy();
      },
    };
  } catch (error) {
    server.close();
    throw error;
  }
}

export async function retainTaskNotifications(sessionDir, refresh) {
  let channel = channels.get(sessionDir);
  if (!channel) {
    channel = {
      users: 0,
      ready: listenForSessionRefresh(refresh).catch((error) => {
        channels.delete(sessionDir);
        throw error;
      }),
    };
    channels.set(sessionDir, channel);
  }
  channel.users++;
  const endpoint = await channel.ready;
  let released = false;
  return {
    notificationId: endpoint.notificationId,
    release() {
      if (released) return;
      released = true;
      if (--channel.users) return;
      channels.delete(sessionDir);
      endpoint.close();
    },
  };
}

export function notifyTaskOwner(id, deadlineAt) {
  const socket = createConnection(taskNotificationPath(id));
  socket.unref();
  socket.setTimeout(Math.max(1, deadlineAt - Date.now()), () => socket.destroy());
  socket.once("error", () => socket.destroy());
  socket.once("connect", () => socket.end("!"));
}

export function observeTaskOwner(id, onDisconnect) {
  let observer = observers.get(id);
  if (!observer) {
    const socket = createConnection(taskNotificationPath(id));
    socket.unref();
    observer = { socket, callbacks: new Set() };
    observers.set(id, observer);
    socket.once("error", () => socket.destroy());
    socket.once("close", () => {
      if (observers.get(id) !== observer) return;
      observers.delete(id);
      for (const callback of observer.callbacks) callback();
    });
  }
  observer.callbacks.add(onDisconnect);
  return () => {
    observer.callbacks.delete(onDisconnect);
    if (observer.callbacks.size || observers.get(id) !== observer) return;
    observers.delete(id);
    observer.socket.destroy();
  };
}
