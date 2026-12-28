/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
export const taskPurposeSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .optional()
  .describe("Briefly describe the intended outcome of this task.");
