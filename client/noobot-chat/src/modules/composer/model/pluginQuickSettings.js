/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, ref, watch } from "vue";
import { isPluginQuickSettingValue, pluginQuickSettingApplies } from "@noobot/plugin-protocol";

export const COMPOSER_QUICK_SETTINGS = Symbol("composerQuickSettings");

export function sliderValue(definition, value) {
  return definition.control === "inverseSlider"
    ? definition.maximum - (value - definition.minimum)
    : value;
}

export function useComposerQuickSettings({ catalog, scenario, selectedPlugins, load, persist }) {
  const stored = ref(load());
  watch(
    load,
    (values) => {
      stored.value = values;
    },
    { flush: "sync" },
  );
  const definitions = computed(() => {
    const selected = new Set(selectedPlugins.value);
    return catalog.value.filter(
      (item) => selected.has(item.pluginId) && pluginQuickSettingApplies(item, scenario.value),
    );
  });
  const selection = computed(() => {
    const values = stored.value[scenario.value] ?? {};
    return Object.fromEntries(
      definitions.value.flatMap(({ key }) =>
        Object.hasOwn(values, key) ? [[key, values[key]]] : [],
      ),
    );
  });
  function effectiveValue(item) {
    const values = selection.value;
    return Object.hasOwn(values, item.key) ? values[item.key] : item.defaultValue;
  }

  function read(key) {
    const item = definitions.value.find((definition) => definition.key === key);
    return item && { ...item, value: effectiveValue(item) };
  }

  function select(paramKey, position) {
    const item = definitions.value.find(({ key }) => key === paramKey);
    if (!item || !isPluginQuickSettingValue(item, position)) {
      throw new TypeError("invalid_plugin_quick_setting_selection");
    }
    const key = scenario.value;
    const value = sliderValue(item, position);
    if (value === effectiveValue(item)) return;
    const values = { ...stored.value[key], [item.key]: value };
    persist(key, values);
    stored.value = { ...stored.value, [key]: values };
  }
  return { selection, scenario, read, select };
}
