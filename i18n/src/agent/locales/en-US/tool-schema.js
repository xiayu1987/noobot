/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { buildToolSchemaFlat } from "../../../shared/tool-schema-flat.js";
import { EN_US_TOOL_SCHEMA } from "../tool-schema.js";

export const TOOL_SCHEMA_BY_TOOL = EN_US_TOOL_SCHEMA;

export const TOOL_SCHEMA_FLAT_GENERATED = buildToolSchemaFlat(TOOL_SCHEMA_BY_TOOL);
