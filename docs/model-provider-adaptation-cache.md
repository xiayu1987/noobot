# 模型供应商适配与 Prompt Cache

本文说明 Noobot 当前模型运行时的供应商识别、默认参数和缓存策略。模型字段契约以 `@noobot/model-protocol` 为唯一事实源；请求适配以 `@noobot/model-runtime` 为唯一实现。

## 代码边界

- `model-protocol/src/model/provider-spec.js`：provider 配置字段、推理传输参数表和 operator 契约。
- `model-protocol/src/model/model-adapter.js`：模型系列到 wire adapter 的不可配置事实映射。
- `model-runtime/src/normalization/spec-normalizer.js`：运行时默认参数与模型系列分类。
- `model-runtime/src/policies/cache-policy-engine.js`：供应商缓存参数与采样参数编译。
- `model-runtime/src/adapters/`：兼容接口、原生 Messages 接口及 Responses API 选择。
- `agent/src/models/tool/binding-adapter.js`：工具名称、排序，以及按 provider 的 `strict_tool_schema` 声明传递 strict。
- `model-proxy/src/cache-diagnostics.js`：代理侧缓存诊断。

Agent、插件和代理不得复制上述规则或自行识别供应商。

## 统一传输格式与供应商识别

传输 adapter 不是配置字段。`format` 和 `adapter_id` 已从配置协议移除；规范化阶段根据模型系列事实源生成内部 `adapterId`，并拒绝/忽略配置中的传输覆盖。供应商由解析后的 `base_url` 主机确定；具体映射以协议代码为准，不在文档中重复维护端点清单。未知主机或尚未解析的地址占位符使用 `generic`。

模型系列只根据实际 `model` 名称分类；配置 alias 不参与模型系列识别。环境变量名也不用于推断供应商。系列能力和传输 adapter 由协议事实源与运行时适配层统一维护。端点是否接受可选请求字段不能由模型系列证明，必须由 provider 配置显式声明。

推理传输参数不由模型名推导，而是每个 provider 用 `reasoning_effort_parameter` 显式声明，取值限于 `reasoning_effort`、`thinking_level`、`enable_thinking`。参数名到线上值形态的映射维护在 `model-protocol/src/model/provider-spec.js`：前两者携带强度枚举，`enable_thinking` 是布尔开关，`reasoning_effort=none` 转为 `false`，其他档位转为 `true`。

`reasoning_effort_options` 是该 provider 支持的档位全集，最低档在前。超出该集合的配置值不是受支持的事实，会回落到最低档；需要抑制思考时使用最低档，而不是硬编码某个字面量。

## 运行时默认参数

配置文件可以省略采样参数。运行时按“传输 → operator → 模型系列 → 具体模型”应用默认值，用户显式配置始终优先。模型系列分类同时用于采样默认值和查找不可配置的传输 adapter。默认参数维护在 `model-runtime/src/normalization/spec-normalizer.js`，不要复制到模型库条目中。

当兼容接口配置显式给出 `top_p` 而未给出 `temperature` 时，运行时不会再补 `temperature`，避免同时发送两种采样控制。

## 缓存策略

`model-runtime/src/policies/cache-policy-engine.js` 会先从 `extra_body` 移除所有跨供应商缓存字段，再从 provider 协议的唯一字段编译请求。`extra_body` 不是缓存配置入口；这样不会出现显式配置与透传字段相互覆盖的第二事实源。

### 统一缓存策略

用户只配置 `prompt_cache_fields`，从当前模型系列公布的候选列表中选择目标端点支持的请求字段。字段值由系统生成，用户不能直接填写传输值：

| 选择项                   | 系统生成值                                                             |
| ------------------------ | ---------------------------------------------------------------------- |
| `prompt_cache_key`       | `noobot-<flow>-<model>`                                                |
| `prompt_cache_options`   | 按协议生成 `{ "ttl": "30m" }` 或 `{ "mode": "implicit", "ttl": "5m" }` |
| `prompt_cache_retention` | `"24h"`                                                                |
| `cache_control`          | `{ "type": "ephemeral" }`                                              |

运行时不会根据 `operatorId`、模型名、base URL、API key 或反代错误自动启用字段，也不会在 400 后删除字段重试。未选择时完全省略。`extra_body` 中的同名字段会被移除，避免形成第二配置入口；官方端点与兼容端点遵守同一规则。

协议和模型库承担不同职责：

- `MODEL_FAMILY_PROMPT_CACHE_FIELDS` 是模型系列的**可配置候选上限**。它由当前 wire adapter 能表达的协议决定，并包含兼容接口可能实现的新旧缓存字段；它不等于目标端点默认支持声明。
- [模型模板](../model-protocol/model-library/providers) 是具体模型的**官方默认选择事实**。只有官网确认且当前 adapter 能正确表达的字段才会默认勾选。
- provider 的 `prompt_cache_fields` 是用户对实际目标端点的**显式选择**。运行时只发送这里选中的字段，并校验它没有越过模型系列候选上限。

具体候选上限以模型系列协议为准，具体默认选择以模型库为准，不在本文重复维护厂商或型号清单。原生 Messages 接口和兼容接口能表达的缓存字段不同；同名字段的值形态和放置位置也必须由适配器统一处理。

模型库显式保存各模型的 `prompt_cache_fields` 默认事实。代码只校验默认值没有越过所属系列上限，不用型号正则重复推导。配置模板和实际配置是这些默认值的持久化投影；修复会补齐缺失字段，不覆盖用户已保存的合法选择。未知兼容模型默认不发送缓存字段。

前端候选项来自模型系列协议，模型库只决定初始默认勾选，不裁剪用户选择。选择 `prompt_cache_key` 后由系统生成稳定键；`prompt_cache_options`、`prompt_cache_retention` 和 `cache_control` 仅在目标端点明确支持时选择。适配器按接口契约生成请求体、请求头或消息块标记；不要在业务调用处复制这些转换。

服务端隐式缓存和需要独立资源生命周期的显式缓存，不等同于请求内的缓存字段。默认空列表不代表服务端没有缓存。排查时应检查实际请求和返回的缓存统计，不根据厂商名称或型号猜测能力，也不通过删除参数后重试掩盖配置错误。

## Responses API

`use_responses_api` 是显式 provider 配置。运行时默认值以规范化策略为准；调用方不得根据版本、alias 或供应商名称自行切换传输方式。

Noobot 不保存或复用 `previous_response_id`。Session、编辑重发、分支、子 Session 和多 Agent 上下文仍由 Noobot 自己的协议管理，不能在继续发送完整消息的同时推导 provider thread。

## 工具绑定

`agent/src/models/tool/binding-adapter.js` 负责：

- 校验并去重工具名称；
- 按工具名称稳定排序；
- 只按 provider 协议字段 `strict_tool_schema` 传递 strict，不按工具名降级；
- 对当前适配器不支持的 tool-search 形态执行明确过滤。

业务调用方不得再次排序、降级或按 alias 推断工具能力。

## 配置原则

模型条目只声明身份、凭据地址、能力和用户确实需要覆盖的参数：

`adapter_id` 不属于配置字段；传输适配器由模型系列事实自动绑定。

```json
{
  "enabled": true,
  "api_key": "${MODEL_API_KEY}",
  "base_url": "${MODEL_API_ADDRESS}",
  "model": "<configured-model-name>",
  "reasoning_effort": "medium",
  "tool_reasoning_effort": "medium",
  "reasoning_effort_options": ["none", "low", "medium", "high", "xhigh", "max"],
  "reasoning_effort_parameter": "reasoning_effort"
}
```

通常不需要覆盖采样参数、输出长度或缓存字段。只有目标端点协议明确支持时，才选择对应缓存字段。例如，支持以下字段的端点可配置为：

```json
{
  "prompt_cache_fields": ["prompt_cache_key", "prompt_cache_options"]
}
```

其他端点可按协议选择 `prompt_cache_retention` 或 `cache_control`。前端配置页从同一协议列表生成多选控件，不能输入任意字段或覆盖系统值。示例中的参数名须在实际 `config-params.json` 中定义，模型名和能力档位须替换为当前配置支持的值。

## 验证与排查

```bash
npm test -w @noobot/model-protocol
npm test -w @noobot/model-runtime
```

缓存未命中时依次核对实际请求字段、system 前缀、工具名称和 schema 顺序，以及供应商返回的 cached-token 统计。不得根据 alias、模型名、环境变量名或相似 URL 推断供应商能力。端点返回 `Unsupported parameter` 时应修正该 provider 的能力声明，不得静默删参重试。
