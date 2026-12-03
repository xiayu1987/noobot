# workflow-graph 组件说明

该目录用于承载「工作流消息」里的 Canvas 图形化流程组件，采用**布局协调器 + 原子子组件**模式：

- `WorkflowCanvasGraph.vue`：布局协调器（计算节点位置、并行分组、选中态、缩放、minimap、运行态检查面板）
- `../../utils/workflowTopology.js`：纯拓扑布局计算，按最长路径分层，同层按入边声明顺序、节点声明顺序排列；环及其阻塞的后继节点按节点声明顺序排在已遍历层之后。
- `WorkflowGraphEdges.vue`：仅负责 canvas 连线渲染
- `WorkflowGraphNode.vue`：仅负责模型节点卡片渲染与点击事件
- `WorkflowGraphStatusBadge.vue`：仅负责节点状态徽标渲染

## 数据契约（nodes）

`WorkflowCanvasGraph` 的 `nodes` 输入以工作流引擎结构为准：

```text
Model Node
  -> NodeBox / ActionNodeState / actionNodeStateId
      -> StepBox / StepState / stepId
          -> sub-agent session
```

推荐字段：

- `nodeName: string` 模型节点名
- `nodeId: string` 模型节点ID
- `type: "action" | "state"` 节点类型
- `stateType: number` 状态节点类型（可选）
- `status`：协议 `WORKFLOW_NODE_STATUS` 取值 `pending | ready | running | succeeded | failed | stopped | skipped`（可选，缺省视为 `pending`）
- `transition: number`（可选，排序）
- `parallelWave: number`（可选，并行层）
- `waveOrder: number`（可选，并行层内顺序）
- `actionNodeStates: Array` 动作节点运行态节点Box列表：

```js
{
  actionNodeStates: [
    {
      actionNodeStateId: "...",
      steps: [
        {
          stepId: "...",
          stepIndex: 0,
          dialogProcessId: "...", // 子 agent 对话流程ID，用于打开 session
          sessionId: "...",
          rootSessionId: "...",
          status: "failed", // 协议 WORKFLOW_NODE_STATUS
          failure: { source: "...", code: "...", message: "..." }, // 仅 failed/stopped 携带，其余为 null
        },
      ],
    },
  ],
}
```

动作节点点击只打开/收起运行态检查面板，不改变模型图拓扑布局；**子 agent session 挂在 step box 上**，由 step 点击触发打开。

## 连线绘制契约

`WorkflowCanvasGraph` 是连线坐标的唯一生成者，向 `WorkflowGraphEdges` 提供必填的正数 `width`、`height` 和 `segments` 数组。每条连线包含有限数值 `fromX`、`fromY`、`toX`、`toY` 和布尔值 `highlighted`；侧轨连线额外包含有限数值 `busX`，中心连线不提供该字段。

布局或选中态变化时，布局协调器重新生成整个 `segments` 数组，不原地修改已传递的连线。绘制组件在挂载时绘制一次，并通过同一个更新后监听器处理尺寸和数组替换，使同一批更新只绘制一次；不重复归一化坐标或序列化连线。

## 事件契约

`WorkflowCanvasGraph` 对外事件：

- `node-click(node)`：点击动作模型节点，仅用于打开/收起运行态检查面板后的通知
- `step-click(step)`：点击步骤Box，用于打开子 agent session
- `update:selectedDialogProcessId(dialogProcessId)`：受控选中 step dialogProcessId 回传

## dialogProcessId 约定

- 组件内部和对外 prop/event 统一使用 `dialogProcessId`。
- 对话流程身份解析只读取 `dialogProcessId`，不从别名或其他字段推断。
- 步骤身份在节点归一化时汇总，选中态统一读取该汇总结果。

## 扩展建议

- 若后端后续提供更丰富的节点Box/步骤Box元数据，可继续挂在 `actionNodeStates[].steps[]`，图组件不需要反查语义图。
- 若需支持更复杂并行/汇聚，可在布局层新增 `row type` 与 `anchor` 概念，子组件无需改动。
