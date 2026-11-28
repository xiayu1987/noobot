/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { reactive } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import ElementPlus from "element-plus";
import {
  CONFIG_DOCUMENT_SCOPE,
  requireConfigEditDocument,
  toPersistedConfigDocument,
} from "@noobot/agent-config-protocol";
import { PARTITION_JOURNAL_LIMIT_FIELDS } from "@noobot/session-protocol/partition-journal-budget";
import { PATH_POLICY_CONTRACT } from "@noobot/path-resolver/policy-defaults";
import ConfigFieldControl from "../../../../src/modules/settings/components/ConfigFieldControl.vue";
import { getConfigSections } from "../../../../src/modules/settings/state/configStructureContract.js";
import { useLocale } from "../../../../src/shared/i18n/useLocale.js";

const { locale, setLocale, translate } = useLocale();
const initialLocale = locale.value;
afterEach(() => setLocale(initialLocale));
const sections = getConfigSections(CONFIG_DOCUMENT_SCOPE.GLOBAL);
function nodeAt(...keys) {
  let children = sections;
  let node;
  for (const key of keys) {
    node = children.find((entry) => entry.key === key);
    children = node.children;
  }
  return node;
}
function walk(node, visit) {
  visit(node);
  for (const child of node.children || []) walk(child, visit);
  if (node.item) walk(node.item, visit);
}
function control(node, container) {
  return mount(ConfigFieldControl, {
    props: { node, container },
    global: { plugins: [ElementPlus] },
  });
}

describe("system configuration field contracts", () => {
  it("uses fixed types throughout storage and security, never a generic value-type selector", () => {
    for (const key of ["partitionSessionStorage", "security"]) {
      walk(nodeAt(key), (node) => expect(node.kind, node.path).not.toBe("raw"));
    }
    const limits = nodeAt("partitionSessionStorage", "journalLimits").children;
    expect(limits.map((node) => node.key)).toEqual([...PARTITION_JOURNAL_LIMIT_FIELDS]);
    expect(limits.every((node) => node.kind === "integer")).toBe(true);
    expect(nodeAt("partitionSessionStorage", "journalLimits", "batchWaitMs").minimum).toBe(0);
    expect(nodeAt("security", "path_policy", "resolution", "follow_symbolic_links").kind).toBe(
      "boolean",
    );
  });

  it("projects path permission and display options from the owning protocol", () => {
    const roles = PATH_POLICY_CONTRACT.fields.roles.fields;
    const access = nodeAt("security", "path_policy", "roles", "super_admin", "host", "access");
    expect(access.kind).toBe("enum");
    expect(access.options).toEqual(roles.superAdmin.fields.host.fields.access.values);
    const views = nodeAt("security", "path_policy", "capabilities", "file.read", "accepted_views");
    expect(views.kind).toBe("enum_list");
    expect(views.options).toEqual(
      PATH_POLICY_CONTRACT.fields.capabilities.fields["file.read"].fields.acceptedViews.item.values,
    );
    const display = nodeAt("security", "path_policy", "display", "file_tools");
    expect(display.kind).toBe("enum");
    expect(display.options).toEqual(PATH_POLICY_CONTRACT.fields.display.fields.fileTools.values);
    expect(() =>
      requireConfigEditDocument(
        {
          security: { path_policy: { roles: { super_admin: { host: { access: "invalid" } } } } },
        },
        { scope: CONFIG_DOCUMENT_SCOPE.GLOBAL },
      ),
    ).toThrow();
  });

  it.each([
    ["zh-CN", "Docker 镜像"],
    ["en-US", "Docker image"],
  ])("labels Docker images without relabeling media in %s", (language, expected) => {
    setLocale(language);
    const node = nodeAt("security", "execution_isolation", "sandbox", "image");
    const wrapper = control(node, reactive({ image: "noobot:latest" }));
    expect(wrapper.find(".field-name").text()).toBe(expected);
    expect(wrapper.find(".field-hint").text()).toBe("image");
    expect(translate("configFields.image")).not.toBe(expected);
    wrapper.unmount();
  });

  it.each(["zh-CN", "en-US"])(
    "masks the administrator connection code until the eye is clicked in %s",
    async (language) => {
      setLocale(language);
      const container = reactive({ connect_code: "test-password" });
      const wrapper = control(nodeAt("super_admin", "connect_code"), container);
      expect(wrapper.find("input").attributes("type")).toBe("password");
      await wrapper.find(".el-input__password").trigger("click");
      expect(wrapper.find("input").attributes("type")).toBe("text");
      await wrapper.find(".el-input__password").trigger("click");
      expect(wrapper.find("input").attributes("type")).toBe("password");
      await wrapper.find("input").setValue("updated-password");
      expect(container.connect_code).toBe("updated-password");
      wrapper.unmount();
    },
  );

  it("localizes every storage and path-policy field in both languages", () => {
    for (const language of ["zh-CN", "en-US"]) {
      setLocale(language);
      for (const root of [nodeAt("partitionSessionStorage"), nodeAt("security", "path_policy")]) {
        walk(root, (node) => {
          if (node.key === "*" || node.key.includes(".")) return;
          const key = `configFields.${node.labelKey || node.key}`;
          expect(translate(key), node.path).not.toBe(key);
        });
      }
    }
  });

  it("preserves runtime path policy fields through persistence conversion and edit validation", () => {
    const document = toPersistedConfigDocument({
      security: {
        pathPolicy: {
          roles: { superAdmin: { host: { deniedRoots: ["/private"] } } },
          resolution: { followSymbolicLinks: false },
        },
      },
    });
    expect(document.security.path_policy.roles.super_admin.host.denied_roots).toEqual(["/private"]);
    expect(requireConfigEditDocument(document, { scope: CONFIG_DOCUMENT_SCOPE.GLOBAL })).toBe(
      document,
    );
  });
});
