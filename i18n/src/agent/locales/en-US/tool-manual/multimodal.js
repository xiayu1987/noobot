/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { generationManual } from "../../generation-manual.js";
import { ASSISTANCE_TOOL_SCHEMA } from "../tool-schema/assistance.js";

export const MULTIMODAL_MANUAL = {
  ...generationManual(ASSISTANCE_TOOL_SCHEMA),
  multimodal_parse: {
    summary: "Parse images, audio, video, and binary documents, returning structured content.",
    usage: ["{{tool:multimodal_parse}}({ inputs, prompt, model_name })"],
    params: {
      inputs:
        "Array of items to parse, each { source: logical path or attachmentRef }, at least one.",
      prompt: "Parsing requirements, optional. Use it to set extraction focus and output shape.",
      model_name: "Model that performs the parsing, optional.",
    },
    notes: [
      "Use {{tool:read_file}} for text files; this tool targets images, audio, video, and binary documents.",
      "When parsing documents or requirements, preserve original structure, order, and verbatim text, including headings, tables, lists, headers and footers, and text inside diagrams.",
      "Read images region by region, top to bottom and left to right, and re-check edges, the bottom, sides, table cells, connector labels, and small type.",
    ],
    pitfalls: [
      "Mark unreadable regions explicitly. Do not guess, silently correct, or replace verbatim extraction with a summary.",
      "State the last visible text and whether anything is cropped or occluded, rather than asserting completeness that cannot be verified.",
    ],
  },
};
