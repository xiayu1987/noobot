/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createApp } from "vue";
import { createPinia } from "pinia";
import { ElMessage } from "element-plus";
import "element-plus/dist/index.css";
import "./shared/styles/style.css";
import App from "./app/shell/App.vue";
import { installElementPlusComponents, installFrontendPlugins } from "./app/entrypoints.js";
import { installGlobalErrorBoundary } from "./app/globalErrorBoundary.js";
import { loadPluginPreferences } from "./app/storage/uiPreferencesStorage.js";

loadPluginPreferences();
const app = createApp(App);
installGlobalErrorBoundary(app, { target: window, notifyError: ElMessage.error });
app.use(createPinia());
installElementPlusComponents(app);
await installFrontendPlugins();
app.mount("#app");
