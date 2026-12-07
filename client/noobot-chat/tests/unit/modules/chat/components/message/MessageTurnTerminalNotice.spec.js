/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import MessageTurnTerminalNotice from "../../../../../../src/modules/chat/components/message/MessageTurnTerminalNotice.vue";
import { TURN_RUNTIME_TERMINAL } from "../../../../../../src/modules/chat/runtime/run-state-machine/turnTerminal.js";
import { useLocale } from "../../../../../../src/shared/i18n/useLocale.js";
import { createElementPlusMountOptions } from "../../../../fixtures/elementPlusStubs.js";

function mountNotice(turnStatus) {
  return mount(MessageTurnTerminalNotice, {
    props: { turnStatus },
    global: createElementPlusMountOptions(),
  });
}

it("renders a stop as a status and removes the notice on completion", async () => {
  const { translate } = useLocale();
  const wrapper = mountNotice({ status: TURN_RUNTIME_TERMINAL.USER_STOPPED });
  expect(wrapper.get('.message-turn-terminal-notice[role="status"]').text()).toBe(
    translate("message.turnTerminalUserStopped"),
  );
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);

  await wrapper.setProps({ turnStatus: { status: TURN_RUNTIME_TERMINAL.COMPLETED } });
  expect(wrapper.find(".message-turn-terminal-notice").exists()).toBe(false);
  wrapper.unmount();
});

it("renders a failure as an alert with the supplied reason, when present", async () => {
  const { translate } = useLocale();
  const status = TURN_RUNTIME_TERMINAL.ERROR;
  const failureMessage = "Provider rejected the request";
  const wrapper = mountNotice({ status, failureMessage });
  const label = translate("message.turnTerminalError");
  const details = translate("message.turnTerminalErrorDetail", { error: failureMessage });
  expect(wrapper.get('.message-turn-terminal-notice[role="alert"]').text()).toBe(
    `${label} — ${details}`,
  );
  expect(wrapper.find('[role="status"]').exists()).toBe(false);

  await wrapper.setProps({ turnStatus: { status } });
  expect(wrapper.get('[role="alert"]').text()).toBe(label);
  wrapper.unmount();
});
