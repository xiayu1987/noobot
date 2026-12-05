# workflow

Noobot workflow engine library (**ESM**).

> Note: this library only accepts workflow semantic objects; it does not parse text DSL.

## Install / Use

```js
import workflow from "workflow";
// or
import {
  compileWorkflowSemantic,
  startWorkflowInstance,
  startWorkflowInstanceById,
  getWorkflowInstanceSnapshot,
  resolveWorkflowUpstreamActionSteps,
  advanceWorkflowInstanceById,
  releaseWorkflowInstance,
} from "workflow";
```

## Stable Facade API

- `compileWorkflowSemantic(semantic)`: supports `state` and `action` nodes only.
- `startWorkflowInstance({ model })`
- `startWorkflowInstanceById({ instanceId, semantic })`: `instanceId` is required; an existing id is rejected.
- `getWorkflowInstanceSnapshot({ instanceId })`: throws for an unknown instance.
- `resolveWorkflowUpstreamActionSteps({ instanceId, stepId })`
- `advanceWorkflowInstanceById({ instanceId, action })`: accepts the action types in `WORKFLOW_ACTION_TYPE`; it does not insert steps into a running action.
- `releaseWorkflowInstance({ instanceId })`: throws for an unknown instance.

## Extension API

```js
import workflowExtension from "workflow/extension";
// or
import { registerModelBoxFactory } from "workflow/extension";
```

`ModelBoxFactory` provides construction hooks through `getModelBox`, `getFlowtoBox`, `getActionNodeBox`, and `getStateNodeBox`.

### Migrating extensions after composite-node removal

`ModelBoxFactory#getCompositeNodeBox` has been removed from the public extension class. This changes the public API for extensions that call or override this method.

Extensions using composite nodes must express their workflow as `state` and `action` nodes connected by `flowtos`, then compile it through `compileWorkflowSemantic`. Move node-construction customizations into the corresponding supported factory hooks and register the factory through `workflow/extension`.

Extensions using `next_add_step` must construct the required steps when creating the action node state through `getActionNodeBox`. Runtime actions are defined by `WORKFLOW_ACTION_TYPE`.
