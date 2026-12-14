/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  MODEL_OPERATION_KIND,
  MODEL_GENERATION_OPTION_FIELDS,
  normalizeModelOperation,
} from "@noobot/model-protocol";

export function buildGenerationOperation({ input, prompt, outputType }) {
  const options = {};
  const fields = MODEL_GENERATION_OPTION_FIELDS[outputType];
  for (const [source, target] of Object.entries(fields)) {
    if (input[source] !== undefined) options[target] = input[source];
  }
  return normalizeModelOperation({
    kind: MODEL_OPERATION_KIND.MEDIA_GENERATION,
    input: { prompt, outputType },
    options,
  });
}
