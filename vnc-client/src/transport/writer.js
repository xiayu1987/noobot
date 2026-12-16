/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function createWriter(getSocket, onFailure) {
  const queue = [];
  let failure;
  let detach;
  function close(error = new Error("VNC writer closed")) {
    if (failure) return;
    failure = error;
    detach?.();
    for (const item of queue.splice(0)) item.reject(error);
  }
  function fail(error) {
    if (failure) return;
    close(error);
    onFailure?.(failure);
  }
  function flush() {
    const item = queue[0];
    if (!item) return;
    const socket = getSocket();
    if (socket.destroyed) return fail();
    let written = false,
      drained = false;
    function advance() {
      if (!written || !drained || queue[0] !== item) return;
      detach();
      queue.shift();
      item.resolve();
      flush();
    }
    function drain() {
      drained = true;
      advance();
    }
    const closed = () => fail();
    detach = () => {
      socket.off("close", closed);
      socket.off("drain", drain);
      detach = undefined;
    };
    socket.once("close", closed);
    try {
      drained = socket.write(item.data, (error) => {
        if (error) return fail(error);
        written = true;
        advance();
      });
      if (!drained && !failure) socket.once("drain", drain);
      advance();
    } catch (error) {
      fail(error);
    }
  }
  function send(data) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      queue.push({ data, resolve, reject });
      if (queue.length === 1) flush();
    });
  }
  return { send, close };
}
