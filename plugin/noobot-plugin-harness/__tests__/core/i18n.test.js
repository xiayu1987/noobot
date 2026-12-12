/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { HARNESS_I18N_KEYSET, I18N_TEXT, LOCALE, translateI18nText } from "../../src/i18n.js";
import { formatHarnessCoreError, HARNESS_CORE_ERROR } from "../../src/core/error-messages.js";

test("Harness dictionaries agree on keys and required parameters", () => {
  const zh = I18N_TEXT[LOCALE.ZH_CN];
  const en = I18N_TEXT[LOCALE.EN_US];
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  const tokens = (value) => new Set(value.match(/\{\w+\}/g));
  for (const key of Object.keys(zh)) {
    assert.ok(zh[key].trim() && en[key].trim(), key);
    assert.deepEqual(tokens(zh[key]), tokens(en[key]), key);
  }
});

for (const locale of [LOCALE.ZH_CN, LOCALE.EN_US]) {
  test(`Harness interpolates explicit values once in ${locale}`, () => {
    const key = HARNESS_I18N_KEYSET.WORKFLOW_PROMPTS.DYNAMIC_POLICY_PROMPT_PROTOCOL_INSTRUCTION;
    const rendered = translateI18nText(locale, key, { block: "TEST_BLOCK" });
    assert.ok(rendered.includes("[TEST_BLOCK]") && rendered.includes("[/TEST_BLOCK]"));
    assert.ok(!rendered.includes("{block}"));
    const errorKey = HARNESS_CORE_ERROR.CLEANUP_OLD_RUNS_FAILED;
    for (const message of [0, "", "{message}$&"]) {
      assert.equal(
        formatHarnessCoreError(errorKey, { locale, params: { message } }),
        I18N_TEXT[locale][errorKey].replace("{message}", () => String(message)),
      );
    }
  });

  test(`Harness rejects absent messages and parameters in ${locale}`, () => {
    assert.throws(() => translateI18nText(locale, "unknown"), /Unknown harness message/);
    assert.throws(() => translateI18nText(locale, "constructor"), /Unknown harness message/);
    const key = HARNESS_CORE_ERROR.CLEANUP_OLD_RUNS_FAILED;
    assert.throws(() => formatHarnessCoreError(key, { locale }), /Missing \{message\}/);
    assert.throws(() => translateI18nText(locale, key, { message: null }), TypeError);
  });
}
