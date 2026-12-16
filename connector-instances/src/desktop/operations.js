/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { connectorOperation } from "@noobot/connector-protocol";
import {
  gestures,
  MAX_KEY_LENGTH,
  maxTextChars,
  POINTER_BUTTONS,
  scrollSteps,
} from "@noobot/desktop-core/input-contract";
import { fileLimits } from "./file-limits.js";
export const captureSchema = {
  type: "object",
  properties: {
    afterRevision: { type: "integer", minimum: 0 },
    timeoutMs: { type: "integer", minimum: 1, maximum: 60000 },
    region: {
      type: "object",
      properties: {
        x: { type: "integer", minimum: 0 },
        y: { type: "integer", minimum: 0 },
        width: { type: "integer", minimum: 1 },
        height: { type: "integer", minimum: 1 },
      },
      required: ["x", "y", "width", "height"],
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};
export function desktopOperations(protocol, textKind) {
  const { maxBytes, maxBase64Length, maxNameChars } = fileLimits();
  const maxText = maxTextChars();
  return [
    ...["upload", "download"].map((operation) => {
      const upload = operation === "upload";
      return connectorOperation(operation, {
        description: upload
          ? `Create a new file in the configured SFTP account home on this desktop host (${maxBytes} bytes maximum).`
          : `Save a regular file from the configured SFTP account home as a session attachment (${maxBytes} bytes maximum).`,
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", minLength: 1, maxLength: maxNameChars },
            ...(upload ? { contentBase64: { type: "string", maxLength: maxBase64Length } } : {}),
          },
          required: upload ? ["name", "contentBase64"] : ["name"],
          additionalProperties: false,
        },
      });
    }),
    connectorOperation("status", {
      description: `Read the connected ${protocol} desktop dimensions and frame revision.`,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    }),
    connectorOperation("capture", {
      description: `Capture the current ${protocol} desktop as a PNG session attachment. Optionally wait for a revision strictly newer than afterRevision or crop a region.`,
      inputSchema: captureSchema,
    }),
    connectorOperation("key", {
      description: "Press and release a key or combination such as CTRL+A.",
      inputSchema: {
        type: "object",
        properties: { keys: { type: "string", minLength: 1, maxLength: MAX_KEY_LENGTH } },
        required: ["keys"],
        additionalProperties: false,
      },
    }),
    connectorOperation("type", {
      description: `Type ${textKind} text (up to ${maxText} UTF-16 code units) into the focused control.`,
      inputSchema: {
        type: "object",
        properties: { text: { type: "string", minLength: 1, maxLength: maxText } },
        required: ["text"],
        additionalProperties: false,
      },
    }),
    connectorOperation("click", {
      description: "Click a desktop pixel measured from the top left.",
      inputSchema: {
        type: "object",
        properties: {
          x: { type: "integer", minimum: 0 },
          y: { type: "integer", minimum: 0 },
          button: { type: "string", enum: POINTER_BUTTONS },
        },
        required: ["x", "y"],
        additionalProperties: false,
      },
    }),
    ...Object.entries(gestures).map(([name, required]) =>
      connectorOperation(name, {
        description: {
          move: "Move the desktop pointer.",
          scroll: "Scroll at x,y. Positive steps up, negative down; zero is invalid.",
          drag: "Drag the left button from x,y to toX,toY.",
        }[name],
        inputSchema: {
          type: "object",
          properties: Object.fromEntries(
            required.map((k) => [k, k === "steps" ? scrollSteps : { type: "integer", minimum: 0 }]),
          ),
          required,
          additionalProperties: false,
        },
      }),
    ),
  ];
}
