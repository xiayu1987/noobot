/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const messagePresentationProps = {
  sessionDocs: { type: Array, default: () => [] },
  userId: { type: String, default: "" },
  renderMarkdown: { type: Function, required: true },
  formatTime: { type: Function, required: true },
  formatFileSize: { type: Function, required: true },
  isImageMime: { type: Function, required: true },
};

export const sharedMessageRenderProps = {
  ...messagePresentationProps,
  sending: { type: Boolean, default: false },
  currentTurn: { type: Boolean, default: false },
  deleteMonotonicMessage: { type: Function, default: null },
  resendMonotonicMessage: { type: Function, default: null },
  stopExecution: { type: Function, required: true },
  fetchExecutionReport: { type: Function, required: true },
  hideHeader: { type: Boolean, default: false },
};

export const chatMessageItemProps = {
  messageItem: { type: Object, required: true },
  allMessages: { type: Array, required: true },
  ...sharedMessageRenderProps,
};
