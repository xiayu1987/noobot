# Noobot Coding Standard / Noobot 编码规范

> For AI coding only. Keep changes small and strict.  
> 仅供 AI 编程使用。规则从严，改动尽量小。

---

## 1. Naming / 命名规范

### EN

- **No single-letter names** (`t`, `i`, `x` are forbidden for variables and functions).
- Use descriptive, meaningful names that reflect purpose.

### 中文

- **禁止单字母命名**（`t`、`i`、`x` 等不允许用于变量和函数）。
- 使用描述性、有意义的名称，反映其用途。

---

## 2. Legacy Code / 历史兼容代码

### EN

- **No legacy compatibility code** unless explicitly required.
- Remove deprecated patterns when refactoring.

### 中文

- **禁止旧结构兼容代码**，除非明确要求保留。
- 重构时移除已废弃的模式。

---

## 3. Magic Strings / 魔法字符串

### EN

- **No magic strings in business logic**.
- Repeated or semantic strings (event names, statuses, tool IDs, provider names, etc.) must be extracted to constants/enums.
- Inline string literals are only allowed for one-off local values with clear meaning.

### 中文

- **业务逻辑中禁止使用魔法字符串**。
- 对于有业务语义或会复用的字符串（事件名、状态值、工具 ID、provider 名称等），必须提取为常量或枚举。
- 仅一次性、语义清晰的局部值允许内联字符串字面量。

---

## 4. Model Protocol and Runtime / 模型协议与运行时

### EN

- `@noobot/model-protocol` is the single contract for provider configuration and model capabilities.
- `@noobot/model-runtime` is the only provider-identification, model-family policy, request-adaptation, and execution layer.
- The chat transport format is defined by `@noobot/model-protocol`. Provider and model-family differences are data-driven policies selected from the resolved endpoint/model facts, not alternate wire formats or call-site branches.
- Multimodal and reasoning behavior must be declared by model/provider configuration and validated at the runtime boundary.

### 中文

- `@noobot/model-protocol` 是 provider 配置与模型能力的唯一契约。
- `@noobot/model-runtime` 是唯一的供应商识别、模型系列策略、请求适配和执行层。
- 聊天传输格式由 `@noobot/model-protocol` 定义。供应商和模型系列差异由解析后的端点/模型事实选择数据化策略，不新增 wire format 或调用点分支。
- 多模态和推理能力必须由模型/provider 配置声明，并在运行时边界校验。

---

## 5. User-Facing Text / 用户可见文案

### EN

- **All user-facing text must be bilingual** (`zh-CN`, `en-US`).
- **No hardcoded UI/error text** in business logic. Use i18n keys.

### 中文

- **所有用户可见文案必须中英双语**（`zh-CN`、`en-US`）。
- **业务逻辑中禁止硬编码文案**，统一使用 i18n key。

---

## 6. Tool Documentation / 工具文档

### EN

- **Tool docs format**: "what it does + input + output".
- **Dispatcher tool descriptions** (except MCP) must use "can handle ... tasks", not "orchestrate/schedule ...".
- **Param docs format**:
  - With options: `a|b|c + short note`
  - No options: short note only

### 中文

- **工具描述格式**：做什么 + 输入什么 + 返回什么。
- **调度器工具描述**（MCP 除外）必须使用"可处理...任务"，不要写"调度/编排..."。
- **参数描述格式**：
  - 有可选项：`a|b|c + 简要说明`
  - 无可选项：仅简要说明

---

## 7. Frontend / 前端规范

### EN

- **Frontend must handle long content + mobile layout**.
- Load Element Plus base CSS first, then `@noobot/client-shared/styles/app.css`, then app and component styles. The shared entry owns cross-client theme tokens, base styles, and Element Plus overrides. Page and component styles own local layout; use shared tokens instead of restating control sizes or focus styles.
- Use `noobot-icon-button` for icon-only controls. Choose at most one flat variant: `noobot-flat-icon-btn` for standard actions, `noobot-flat-inline-icon-btn` for inline actions, `noobot-tail-btn` for toolbars, or `noobot-copy-button` for compact copy actions. `noobot-icon-button--large` changes only the size. Sizing and interaction states belong to shared button styles.
- Keep the shared keyboard focus outline. Tabs use an inset outline; other focusable controls in clipped containers can opt in with `noobot-focus-inset` rather than overriding the outline locally.
- Use the shared `SideDrawer` component for right-side drawers. Its CSS owns responsive width; consumers supply content and interaction, not width or viewport calculations. Application styling consumes `--noobot-*` design tokens rather than using Element Plus variables as its theme API.
- Use the shared `ModalDialog` for centered dialogs. Consumers choose the standard or `compact` variant and own only dialog content and actions; responsive sizing and dialog chrome belong to the shared overlay stylesheet.
- Use `noobot-tabs` for tabs, `noobot-tabs--wrap` for wrapping labels, and `noobot-tabs--contained` when panes must fill the available space beneath a fixed header. Consumers size the tab group and style their own content; only shared tab CSS may target Element Plus tab internals.
- Use named Noobot media queries for viewport widths (e.g. `@media (--noobot-mobile)`). The shared responsive media contract supplies both the build-time CSS queries and the app shell's `matchMedia` query. Container queries remain local to the component they size.
- **Display limit != counter limit** (e.g., show last 10, count keeps increasing).

### 中文

- **前端必须适配长内容与移动端布局**。
- 加载顺序为 Element Plus 基础样式、`@noobot/client-shared/styles/app.css`、应用及组件样式。共享入口统一管理跨端主题令牌、基础样式和 Element Plus 覆盖。页面和组件只负责局部布局，控件尺寸和焦点样式复用共享令牌，不另写一套。
- 纯图标按钮统一使用 `noobot-icon-button`。扁平变体最多选一个：普通操作用 `noobot-flat-icon-btn`，行内操作用 `noobot-flat-inline-icon-btn`，工具栏用 `noobot-tail-btn`，紧凑复制用 `noobot-copy-button`。`noobot-icon-button--large` 只调整尺寸。尺寸和交互态由共享按钮样式管理。
- 保留共享键盘焦点环。标签页默认使用内嵌焦点环；其他位于裁剪容器中的可聚焦控件可使用 `noobot-focus-inset`，不在组件内另写焦点环。
- 右侧抽屉统一使用共享 `SideDrawer`。响应式宽度由共享 CSS 管理，调用方只负责内容和交互，不传宽度或自行判断视口。应用样式使用 `--noobot-*` 设计令牌，不把 Element Plus 变量当作应用主题接口。
- 居中弹窗统一使用共享 `ModalDialog`。调用方只选择标准或 `compact` 变体，并负责内容与操作；响应式尺寸和弹窗外壳由共享浮层样式管理。
- 标签页统一使用 `noobot-tabs`；标签需要换行时使用 `noobot-tabs--wrap`，面板需要填满固定标签栏下方的可用空间时使用 `noobot-tabs--contained`。调用方只决定标签组的外部尺寸并维护自身内容样式；仅共享标签页样式可访问 Element Plus 内部选择器。
- 视口宽度使用 Noobot 命名媒体查询（如 `@media (--noobot-mobile)`）。CSS 构建和应用壳层的 `matchMedia` 共用同一份响应式协议；容器查询仍由对应组件管理。
- **展示条数限制不等于计数限制**（如只显示 10 条，但计数持续累加）。

---

## 8. Logging Standard / 日志规范

### 8.1 No `console.*` in Core Business Code / 核心业务代码禁止使用 `console.*`

#### EN

- Do NOT use `console.log`, `console.error`, `console.warn`, `console.info`, or `console.debug` in any core business module under `agent/src/`.
- `console.*` output is unstructured, cannot be filtered or routed.
- Core business code should delegate logging to the designated logging infrastructure.

**Exceptions** (allowed to use `console.*`):

- `scripts/`, `agent/scripts/`, `service/scripts/` — CLI tools and validation scripts
- `service/bootstrap/` — startup scripts (e.g., server start message)
- `agent/src/observability/` — the logging infrastructure module itself

#### 中文

- 禁止在 `agent/src/` 下的任何核心业务模块中使用 `console.log`、`console.error`、`console.warn`、`console.info` 或 `console.debug`。
- `console.*` 输出非结构化，无法过滤或路由。
- 核心业务代码应将日志委托给指定的日志基础设施。

**例外**（允许使用 `console.*`）：

- `scripts/`、`agent/scripts/`、`service/scripts/` — CLI 工具和验证脚本
- `service/bootstrap/` — 启动脚本（如服务器启动消息）
- `agent/src/observability/` — 日志基础设施模块本身

---

### 8.2 Use `errorLogger` for Structured Logging / 使用 `errorLogger` 进行结构化日志记录

#### EN

- All error and diagnostic logging in core modules MUST use the injected `errorLogger` instance.

**Injection Chain**:

```
BotManager (errorLogger)
  → SessionExecutionEngine (this.errorLogger)
    → runAgentTurn({ errorLogger })
      → loopState.errorLogger
        → executeToolCall({ errorLogger, userId, sessionId, parentSessionId })
```

**Usage Pattern**:

```javascript
// In function signature — always optional with null default
function myFunction({ ..., errorLogger = null }) {
  try {
    // business logic
  } catch (error) {
    // Non-blocking log (use void to not affect execution flow)
    if (errorLogger && typeof errorLogger.log === "function") {
      void errorLogger.log({
        source: "module-name",
        event: "error_type",
        error: error.message,
        stack: error.stack,
        userId,
        sessionId,
        parentSessionId,
        // ... other context
      });
    }
    throw error;
  }
}
```

#### 中文

- 核心模块中的所有错误和诊断日志必须使用注入的 `errorLogger` 实例。

**注入链路**：

```
BotManager (errorLogger)
  → SessionExecutionEngine (this.errorLogger)
    → runAgentTurn({ errorLogger })
      → loopState.errorLogger
        → executeToolCall({ errorLogger, userId, sessionId, parentSessionId })
```

**使用模式**：

```javascript
// 函数签名中 — 始终使用 null 作为默认值（可选参数）
function myFunction({ ..., errorLogger = null }) {
  try {
    // 业务逻辑
  } catch (error) {
    // 非阻塞日志（使用 void 不影响执行流程）
    if (errorLogger && typeof errorLogger.log === "function") {
      void errorLogger.log({
        source: "module-name",
        event: "error_type",
        error: error.message,
        stack: error.stack,
        userId,
        sessionId,
        parentSessionId,
        // ... 其他上下文
      });
    }
    throw error;
  }
}
```

---

### 8.3 Log Event Fields / 日志事件字段

| Field / 字段                    | Required / 必填 | Description / 说明                                                                            |
| ------------------------------- | --------------- | --------------------------------------------------------------------------------------------- |
| `source`                        | ✅              | Module name (e.g., "tool-runner", "engine", "media") / 模块名称                               |
| `event`                         | ✅              | Event type (e.g., "tool_invoke_error", "llm_call_failed") / 事件类型                          |
| `error`                         | ✅              | Error message string / 错误消息字符串                                                         |
| `userId`                        | ✅              | Current user ID / 当前用户 ID                                                                 |
| `sessionId`                     | ✅              | Current session ID / 当前会话 ID                                                              |
| `parentSessionId`               | ✅              | Parent session ID (empty string if root) / 父会话 ID（根会话为空字符串）                      |
| `stack`                         | ⚠️              | Error stack trace (optional, for debugging) / 错误堆栈（可选，用于调试）                      |
| Additional context / 其他上下文 | ⚠️              | Any relevant business context (toolName, turn, etc.) / 任何相关业务上下文（工具名称、轮次等） |

---

### 8.4 Logging Levels / 日志级别

#### EN

- The `errorLogger` module handles log level routing.
- Core code should NOT implement its own level filtering — just call `errorLogger.log()` with appropriate `event` type.

#### 中文

- `errorLogger` 模块处理日志级别路由。
- 核心代码不应自行实现级别过滤 — 只需调用 `errorLogger.log()` 并传入适当的 `event` 类型。

---

### 8.5 Optional Logger Boundary / 可选日志边界

#### EN

- Functions that declare an optional `errorLogger` boundary MUST use `= null` and handle its absence explicitly.

#### 中文

- 声明可选 `errorLogger` 边界的函数必须使用 `= null`，并显式处理日志器不存在的情况。

---

## 9. Module Exports / 模块导出规范

### EN

- **A barrel must not let two `export *` sources own the same symbol name.**
  ESM drops a name exported by more than one star source instead of raising a
  conflict, so the symbol disappears from the barrel silently. Resolve it with an
  explicit `export { name } from "./owner.js";` or rename so a single module owns
  the name. `npm run check:barrel-star-exports` enforces this.
- **A package subpath does not have to be aggregated into the main entry.**
  Keep a module out of the main entry when importing it would pull in heavy or
  side-effecting dependencies; that exclusion is a real load boundary. Do not add
  or remove aggregation only for symmetry.

### 中文

- **同一 barrel 中禁止两个 `export *` 源拥有同名符号。** ESM 对多个星号源导出的
  同名符号既不报错也不导出，符号会静默消失。必须用显式
  `export { name } from "./owner.js";` 消歧，或重命名使符号归属单一模块。
  由 `npm run check:barrel-star-exports` 强制校验。
- **包子路径不必汇总进主入口。** 当汇总会引入重依赖或带副作用的模块时，应将其
  排除在主入口之外，这属于真实的加载边界；不要仅为对称性增删汇总。

---

## 10. Pre-Merge Checklist / 提交前检查

### EN

- [ ] Build/syntax checks pass.
- [ ] zh/en keys are aligned.
- [ ] No single-letter names added.
- [ ] No magic strings added in business logic.
- [ ] No new hardcoded user text.
- [ ] Model/provider behavior remains inside `model-protocol` and `model-runtime`.

### 中文

- [ ] 构建与语法检查通过。
- [ ] 中英文 key 对齐。
- [ ] 未新增单字母命名。
- [ ] 业务逻辑中未新增魔法字符串。
- [ ] 未新增硬编码用户文案。
- [ ] 模型/provider 行为仍收敛在 `model-protocol` 与 `model-runtime`。
