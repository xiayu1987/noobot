# Frontend Plugin Contract（Manifest V2）

前端插件与 Agent、Service 插件共用 `@noobot/plugin-protocol` 的 Manifest V2。协议版本、入口、Host Port、扩展点和贡献校验均由该包定义；本文只说明前端宿主如何使用该协议。

## 1）Manifest 与入口

插件根目录的 `manifest.json` 按[插件协议](../../../plugin-protocol/README.md)索引文件。`fragments.frontend` 指向前端片段，入口与扩展声明维护在同一文件；`fragments.requires` 指向声明 `frontend.contribute` 的宿主需求片段。构建时通过协议加载器装配，浏览器只消费生成的前端投影。

```json
{
  "entry": "frontend/index.js",
  "contributes": {
    "extensions": [
      {
        "id": "example-card",
        "point": "message.card.pre",
        "component": {
          "module": "./frontend/ExampleCard.vue",
          "export": "default"
        }
      }
    ]
  }
}
```

入口只能导出 `activate(host, config)`。不存在 V1 注册函数、API 版本常量或备用入口。

```js
import { createPluginActivationResult, PLUGIN_SURFACE } from "@noobot/plugin-protocol";

export async function activate(host) {
  host.contributeExtension(host.extensionPoints.MESSAGE_CARD_PRE, {
    id: "example-card",
    when: ({ messageItem } = {}) => messageItem?.type === "example",
    resolveProps: ({ messageItem } = {}) => ({ messageItem }),
  });
  return createPluginActivationResult({
    pluginId: host.pluginMeta.pluginId,
    surface: PLUGIN_SURFACE.FRONTEND,
  });
}
```

组件模块只能在 Manifest 的 `component` 中声明。插件入口不导入组件，也不调用
`defineAsyncComponent`；构建发现阶段为声明生成静态 `import()` loader，`plugin-runtime`
校验声明与 loader 一一对应，前端宿主在提交扩展事务时物化为异步 Vue 组件。入口再次传入
`component` 会直接失败，不存在手工加载分支。

本地组件模块必须使用相对插件根目录的 `./` 路径；宿主公开的插件 API 可以使用包导出名，
例如 `{ "module": "noobot-chat/plugin-api/chat-ui", "export": "AgentExecutionView" }`。
组件型扩展点必须声明组件模块，投影器、路由器、水合器等 provider 扩展点禁止声明组件。

## 2）前端 Host 能力

- `host.contributeExtension(point, contribution)`：提交 Manifest 已声明的扩展。
- `host.extensionPoints`：`@noobot/plugin-protocol` 暴露的扩展点常量。
- `host.pluginMeta`：已校验的插件身份、名称、版本和协议版本。
- `host.logger`：宿主日志接口。
- `host.services.authenticatedRequest.request`：仅当 Manifest 声明 `authenticated_request`、相应权限和路由白名单时提供。

插件不能访问前端内部 registry，也不能注册 Manifest 未声明的扩展。重复的 `point + id` 在同一插件激活事务中直接失败。

插件需要右侧抽屉时，从 `noobot-chat/plugin-api/ui` 导入 `SideDrawer`，通过 `v-model` 管理可见性，提供 `title`、默认内容和可选的 `#footer`。标准变体在移动端铺满视口宽度；`compact` 在所有视口下均受共享宽度上限约束，空间不足时铺满视口。`destroy-on-close` 在关闭后销毁内容；`opened`、`closed` 在对应过渡结束后触发。抽屉统一挂载到 `body`，默认由抽屉主体滚动；内容有独立滚动区时使用 `content-scroll`，由该滚动区负责滚动。不要直接使用 `el-drawer`、转传 Element Plus 布局属性或覆盖抽屉外壳样式。

居中弹窗从同一入口导入 `ModalDialog`，使用 `v-model`、`title`、默认内容及可选的 `#footer`。桌面需要较窄弹窗时使用 `compact`；移动端由共享样式统一适配。`closed` 在关闭过渡结束后触发，可用于资源清理。不直接使用 `el-dialog`，不覆盖弹窗外壳样式。

插件局部样式需要按视口调整时，遵循[共享媒体查询约定](../../../CODING-STANDARD.md#7-frontend--前端规范)，由宿主构建展开；如果布局只取决于插件自身的可用宽度，使用容器查询。

## 3）当前扩展点

扩展点的唯一枚举维护在 `plugin-protocol/src/frontend.js`：

- `message.card.pre`、`message.card.post`
- `message.action.after-pre-cards`、`message.action.post-content`
- `composer.options.model`、`composer.model-options`、`composer.more.actions`
- `markdown.collapse.markers`
- `runtime.stream.route`
- `session.detail.hydrator`、`session.artifact.panel`
- `right.tool.panel`
- `thinking.content.item`：provider，返回 `[{ activityKind, label(translate) }]`。宿主投影把插件声明的
  activity 统一投影为 `plugin_activity` 条目（经过同一套去重与排序），只渲染已注册 `activityKind`
  的条目，标题取 `label`；未注册的条目（例如插件被关闭）不显示。

## 4）加载与失败语义

`client/noobot-chat/scripts/generate-frontend-plugin-entries.js` 只扫描通过 Manifest V2 校验且存在前端入口的插件，并生成入口映射。宿主使用 `@noobot/plugin-runtime` 完成事务化激活：任何入口、权限或贡献校验失败都会回滚该插件本轮贡献，不存在 V1 转换、能力推导或备用插槽。

加载边界固定为两级：宿主先按需加载插件入口；只有扩展实际渲染时，才加载 Manifest 声明的
组件模块。组件内部更细的重能力（例如 3D 物理引擎）仍由插件在能力触发点继续拆分，因为这部分
属于插件内部实现，不进入宿主扩展协议。

完整协议见 [`@noobot/plugin-protocol`](../../../plugin-protocol/README.md)。
