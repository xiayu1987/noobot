/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { text } from "@noobot/shared/value";

export function createExperiencePromptRenderer(labels) {
  return function renderExperiencePrompt(params, { instruction, known, requirements, input }) {
    const protocolNumber = requirements.length + 1;
    return [
      labels.system,
      instruction,
      known,
      "",
      labels.fields,
      text(params.fieldGuide),
      "",
      labels.requirements,
      ...requirements.map((requirement, index) => `${index + 1}. ${requirement}`),
      `${protocolNumber}. ${labels.protocol}${text(params.patchProtocol)}`,
      `${protocolNumber + 1}. ${labels.example}`,
      text(params.patchExample),
      "",
      labels.input,
      input,
    ].join("\n");
  };
}
