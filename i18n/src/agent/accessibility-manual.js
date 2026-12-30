/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  ACCESSIBILITY_SCRIPT_LIMITS,
  ACCESSIBILITY_SCRIPT_METHODS,
  ACCESSIBILITY_SELECTOR_FIELDS,
  ACCESSIBILITY_EVENT_NAMES,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";
import contract from "@noobot/execution-isolation-protocol/android-accessibility-contract" with { type: "json" };

const content = {
  "en-US": {
    summary:
      "Run an async JavaScript function in a dedicated QuickJS/WASM VM, with only android and args injected. This is not Node.js.",
    source:
      "Required async JavaScript function body; await all device calls and return JSON. No imports, file, network, Shell, timers or ADB APIs are provided.",
    args: "Optional JSON object, available as args. It does not select a device, authorization category or session.",
    categories: {
      read: "Open authorized apps, inspect capabilities, windows, snapshots and bounded events",
      nodes: "Unique node selection and advertised actions",
      text: "Text editing and navigation",
      gestures: "Window-relative touch gestures",
      system: "Available system actions",
      capture: "Approved window screenshots",
      assistive: "Magnification and soft keyboard controls",
    },
    rules: [
      `For a requested app with active read access, use await android.launchApp(packageName,{timeoutMs}) before reading it. No extra approval or manual switch is needed. Check (await android.capabilities()).authorization if you need the exact package or its categories. The optional timeout is ${contract.integerRanges.timeoutMs.join("–")} ms (default ${contract.limits.launchTimeoutMs}). Success verifies the active package, clears old handles and binds snapshots, windows and events to that package until another launch or script end. UI_APP_NOT_FOREGROUND does not guarantee the app stayed closed.`,
      "android.snapshot({windowId}) returns Page; omit the object for the active window. Page.nodes are detached metadata; Page.find(selector) returns Node. Page.info()/Node.info() return detached JSON.",
      "Selectors are nonempty exact-match conjunctions. find()/waitFor() require one match; zero throws NODE_NOT_FOUND/WAIT_TIMEOUT, multiple throws NODE_AMBIGUOUS. findAll() returns an array; exists() returns boolean. Never implicitly choose the first match.",
      `android.find/findAll/exists obtain a fresh snapshot; Page.find/findAll/exists are synchronous local queries. android.waitFor(selector,{timeoutMs}) requires a ${contract.integerRanges.timeoutMs.join("–")} ms deadline.`,
      "A new snapshot, screenshot or successful mutation invalidates prior live handles. Reacquire explicitly. Do not retry mutations automatically, including UI_SNAPSHOT_STALE and UI_RESULT_UNKNOWN.",
      "magnification.set requires scale or both centerX and centerY. Use magnification.reset() to reset.",
      "Only one device call may be outstanding. Always await it. Authorization is checked before/after each request, during script execution and before publication admission. Revocation before admission, unknown results or native failures prevent success even if caught.",
      "Screenshots return metadata only; bytes stay outside the guest. Script failure before publication discards them. After final authorization, publication is an irreversible durable commit: later cancellation/revocation does not retract historical artifacts. Check artifactPublication (published/snapshot_unconfirmed/registration_unconfirmed); unconfirmed output uses existing session recovery, not recapture.",
      "return produces {ok,state,result,metrics}; failure has error/code/details instead of result. completed only means the script returned; inspect accepted/verified or read the target state. Earlier actions are not rolled back.",
      "For Node/Page methods use the receiver shown in each method entry. Nested android methods acquire a fresh Page automatically. Page.waitForChange({timeoutMs}) binds the original snapshot.",
      "direction is forward/backward; granularity is 1/2/4/8/16 for character/word/line/paragraph/page. Gesture points use normalized authorized-window coordinates (0..1); stroke startMs/durationMs use milliseconds.",
      "Events accept eventTypes as documented names or numeric IDs, a session-local cursor and timeoutMs; check lost and hasMore. They contain metadata, not source text.",
      "Use advertised action IDs only. Queries of magnification/softKeyboard use get(); mutations require local approval. Query device capabilities for API and device conditions.",
    ],
  },
  "zh-CN": {
    summary:
      "在独立 QuickJS/WASM 虚拟机执行异步 JavaScript，仅注入 android 和 args，不是 Node.js。",
    source:
      "必填异步 JavaScript 函数体；等待所有设备调用，返回 JSON。不开放模块导入、文件、网络、Shell、定时器或 ADB。",
    args: "可选 JSON 对象，通过 args 读取；不能选择设备、授权类别或会话。",
    categories: {
      read: "打开已授权应用、能力发现、窗口、快照和有界事件",
      nodes: "唯一节点选择和已公布动作",
      text: "文本编辑与导航",
      gestures: "授权窗口内触摸手势",
      system: "设备可用系统动作",
      capture: "经批准的窗口截图",
      assistive: "放大及软键盘控制",
    },
    rules: [
      `读取指定应用前，只要该应用的 read 授权有效，直接调用 await android.launchApp(packageName,{timeoutMs})，无需重复授权或让用户手动切换。需要核对包名或类别时查询 (await android.capabilities()).authorization。超时可选，范围 ${contract.integerRanges.timeoutMs.join("–")} 毫秒，默认 ${contract.limits.launchTimeoutMs} 毫秒。成功后已验证活动窗口，旧句柄失效。快照、窗口和事件读取限定在该应用，直到下次启动或脚本结束。UI_APP_NOT_FOREGROUND 不代表应用没有启动。`,
      "android.snapshot({windowId}) 返回 Page；省略参数读取活动窗口。Page.nodes 是脱离设备的元数据；Page.find(selector) 返回 Node。Page.info()/Node.info() 返回 JSON 副本。",
      "选择器非空，属性全部精确匹配。find()/waitFor() 要求唯一命中；未找到抛 NODE_NOT_FOUND/WAIT_TIMEOUT，多项抛 NODE_AMBIGUOUS。findAll() 返回数组，exists() 返回布尔值，不默认取第一项。",
      `android.find/findAll/exists 获取新快照；Page.find/findAll/exists 是同步本地查询。android.waitFor(selector,{timeoutMs}) 必须指定 ${contract.integerRanges.timeoutMs.join("–")} 毫秒期限。`,
      "新快照、截图或成功修改使旧设备引用失效；必须显式重新获取。禁止自动重放修改，UI_SNAPSHOT_STALE、UI_RESULT_UNKNOWN 同样不能重试。",
      "magnification.set 必须提供 scale 或成对的 centerX、centerY；重置使用 magnification.reset()。",
      "同时只允许一个在途设备调用，必须 await。每次请求前后、脚本运行期间及发布准入前检查授权；提交前撤权、原生失败或未知结果即使被脚本捕获也不能成功结束。",
      "截图只向脚本返回元数据，字节不进入虚拟机，发布前脚本失败则丢弃。最终授权校验后进入不可逆持久化提交，之后取消或撤权不撤回历史附件。检查 artifactPublication：published/snapshot_unconfirmed/registration_unconfirmed；未确认发布走既有会话恢复，不重新截图。",
      "return 产生 {ok,state,result,metrics}；失败返回 error/code/details，不含 result。completed 仅表示脚本返回，目标是否成功须检查 accepted/verified 或重新读取。已执行动作不会回滚。",
      "Node/Page 方法按条目中的接收者调用；android 下的嵌套方法自动获取新 Page。Page.waitForChange({timeoutMs}) 绑定原始快照。",
      "direction 仅 forward/backward；granularity 的 1/2/4/8/16 分别表示字符/单词/行/段落/页面。手势点是授权窗口内 0..1 归一化坐标，startMs/durationMs 单位毫秒。",
      "events 的 eventTypes 可传文档中的名称或数值 ID，另支持会话内 cursor、timeoutMs；检查 lost、hasMore。只包含事件元数据，不含源文本。",
      "仅使用设备公布的 actionId。magnification/softKeyboard 的 get() 为查询；修改需要本机确认。先查询设备 capabilities 获取版本和设备限制。",
    ],
  },
};
export function buildAccessibilityManual(locale) {
  const text = content[locale];
  if (!text) throw new Error("unsupported_accessibility_manual_locale");
  return {
    execute_android_accessibility: {
      summary: text.summary,
      usage: ["{{tool:execute_android_accessibility}}({script_body, arguments})"],
      params: { script_body: text.source, arguments: text.args },
      limits: ACCESSIBILITY_SCRIPT_LIMITS,
      rules: text.rules,
      examples: [
        "return await android.capabilities();",
        "await android.launchApp(args.packageName, {timeoutMs:5000}); return (await android.snapshot()).info();",
        "const page = await android.snapshot(); return page.nodes.map(node => node.label);",
        "await (await android.find({editable:true})).setText(args.text); return (await android.snapshot()).find({editable:true}).info();",
      ],
      capabilities: Object.fromEntries(
        Object.entries(contract.categories).map(([category, operations]) => [
          category,
          {
            summary: text.categories[category],
            bindings: ["android"],
            methods: Object.entries(ACCESSIBILITY_SCRIPT_METHODS)
              .filter(([, spec]) => operations.includes(spec.operation))
              .map(([name, spec]) => ({
                receiver: { node: "Node", page: "Page", android: "android" }[spec.scope],
                method: name,
                arguments: spec.args,
                operation: spec.operation,
                required: spec.required,
                optional: spec.options,
              })),
            ...(category === "nodes" ? { selectorFields: ACCESSIBILITY_SELECTOR_FIELDS } : {}),
            ...(category === "read" ? { eventTypes: ACCESSIBILITY_EVENT_NAMES } : {}),
          },
        ]),
      ),
    },
  };
}
