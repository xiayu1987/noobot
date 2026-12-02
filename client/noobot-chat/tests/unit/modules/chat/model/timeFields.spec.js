/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { formatDurationMs } from "../../../../../src/modules/chat/model/timeFields.js";

describe("timeFields thinking duration responsibilities", () => {
  it("formats milliseconds as mm:ss or hh:mm:ss", () => {
    expect(formatDurationMs(0)).toBe("00:00");
    expect(formatDurationMs(65000)).toBe("01:05");
    expect(formatDurationMs(3661000)).toBe("01:01:01");
  });

  it("rejects negative or non-finite durations instead of formatting 00:00", () => {
    expect(() => formatDurationMs(-1)).toThrow(RangeError);
    expect(() => formatDurationMs(Number.NaN)).toThrow(RangeError);
  });
});
