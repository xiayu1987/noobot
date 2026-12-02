/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createTestModelHost } from "../helpers/test-model-host.js";
import { refreshTestConfigSnapshot } from "../helpers/test-runtime-context.js";

import {
  buildSearchEngineRequest,
  createWebSearchTool,
  searchWithSearchEngine,
} from "../../src/tools/ai-models/web-search-tool.js";

test("do_search_web: model_web_search 模式只通过 canonical ModelPort 发起操作", async () => {
  let capturedRequest = null;
  const abortController = new AbortController();
  const runtime = {
    globalConfig: {
      tools: {
        do_search_web: { mode: "model_web_search", model_web_search: { model: "search-model" } },
      },
      providers: {
        "search-model": {
          enabled: true,
          used_for_conversation: true,
          api_key: "test-key",
          model: "gpt-5.5",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          providerId: "openai",
          adapterId: "openai-compatible",
          capabilities: { web_search: true },
        },
      },
    },
    userConfig: {},
    modelHost: createTestModelHost({
      modelPort: {
        async invoke(request) {
          capturedRequest = request;
          return {
            execution: { provider: { operatorId: "openai", adapterId: "openai-compatible" } },
            result: {
              rawText: "search result",
              sources: [{ title: "Noobot", url: "https://example.test/noobot" }],
            },
          };
        },
      },
      modelSpec: null,
    }),
  };
  refreshTestConfigSnapshot(runtime);
  const [tool] = createWebSearchTool({
    agentContext: { bindings: { tools: [{ name: "do_search_web" }], runtime } },
  });
  const result = JSON.parse(
    await tool.invoke({ query: "latest noobot news" }, { signal: abortController.signal }),
  );

  assert.equal(capturedRequest?.operation?.kind, "web_search");
  assert.equal(capturedRequest?.options?.signal, abortController.signal);
  assert.equal(capturedRequest?.model?.model, "gpt-5.5");
  assert.equal(capturedRequest?.operation?.input?.query, "latest noobot news");
  assert.equal(result.text, "search result");
  assert.deepEqual(result.sources, [{ title: "Noobot", url: "https://example.test/noobot" }]);
  assert.equal(result.output, undefined);
  assert.equal(result.mode, "model_web_search");
  assert.equal(result.provider.adapterId, "openai-compatible");
  assert.equal(result.provider.operatorId, "openai");
});

test("do_search_web: Claude 家族透传 Anthropic Messages 执行协议身份", async () => {
  const runtime = {
    globalConfig: {
      tools: {
        do_search_web: { mode: "model_web_search", model_web_search: { model: "claude_opus_5" } },
      },
      providers: {
        claude_opus_5: {
          enabled: true,
          used_for_conversation: true,
          api_key: "test-key",
          model: "claude-opus-5",
          providerId: "anthropic",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          capabilities: { web_search: true },
        },
      },
    },
    userConfig: {},
    modelHost: createTestModelHost({
      modelPort: {
        async invoke() {
          return {
            execution: { provider: { operatorId: "anthropic", adapterId: "anthropic-messages" } },
            result: { rawText: "anthropic search result", sources: [] },
          };
        },
      },
      modelSpec: null,
    }),
  };
  refreshTestConfigSnapshot(runtime);
  const [tool] = createWebSearchTool({
    agentContext: { bindings: { tools: [{ name: "do_search_web" }], runtime } },
  });
  const result = JSON.parse(await tool.invoke({ query: "latest noobot news" }));

  assert.equal(result.mode, "model_web_search");
  assert.equal(result.provider.adapterId, "anthropic-messages");
  assert.equal(result.provider.operatorId, "anthropic");
  assert.equal(result.modelAlias, "claude_opus_5");
  assert.equal(result.model, "claude-opus-5");
  assert.equal(result.text, "anthropic search result");
  assert.equal(result.summary, undefined);
});

test("do_search_web: search_engine 模式按配置生成直连搜索引擎请求", () => {
  const toolCfg = {
    enabled: true,
    mode: "search_engine",
    api_key: "secret",
    prompt: "优先用于补充实时或外部网页信息",
    endpoints: {
      search: {
        description: "搜索网页",
        prompt: "返回可引用的检索结果摘要与来源。",
        custom_param_format: "searx实例地址",
        url: "http://search.local/search",
        query_string_format: "q=搜索内容",
        body_format: "{}",
      },
    },
  };

  const request = buildSearchEngineRequest({
    toolCfg,
    query: "noobot web search",
  });

  assert.equal(request.url, "http://search.local/search?q=noobot+web+search");
  assert.equal(request.method, "GET");
  assert.equal(request.headers.Authorization, "Bearer secret");
  assert.deepEqual(Object.keys(request.headers).sort(), ["Accept", "Authorization"]);
  assert.deepEqual(request.queryString, { q: "noobot web search" });
  assert.equal(request.body, undefined);
});

test("do_search_web: search_engine 模式直接请求搜索引擎地址", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedOptions = null;
  const abortController = new AbortController();
  globalThis.fetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return new Response(JSON.stringify({ results: [{ title: "Noobot" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const result = await searchWithSearchEngine({
      runtime: {},
      abortSignal: abortController.signal,
      toolCfg: {
        enabled: true,
        mode: "search_engine",
        endpoints: {
          search: {
            url: "http://search.local/search",
            query_string_format: "q=搜索内容",
            body_format: "{}",
          },
        },
      },
      query: "noobot",
    });

    assert.equal(capturedUrl, "http://search.local/search?q=noobot");
    assert.equal(capturedOptions.method, "GET");
    assert.equal(capturedOptions.signal, abortController.signal);
    assert.deepEqual(result.data, { results: [{ title: "Noobot" }] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("do_search_web: search_engine 模式缺少 endpoints.search.url 时报错", async () => {
  await assert.rejects(
    () =>
      searchWithSearchEngine({
        runtime: {},
        toolCfg: {
          enabled: true,
          mode: "search_engine",
          endpoints: { search: {} },
        },
        query: "noobot",
      }),
    /endpoints\.search\.url|搜索引擎模式需要配置/,
  );
});

test("do_search_web: model_web_search 未显式声明模型时失败，不回退到运行时模型", async () => {
  let invoked = false;
  const runtime = {
    runtimeModel: "search-model",
    globalConfig: {
      tools: { do_search_web: { mode: "model_web_search", model_web_search: {} } },
      providers: {
        "search-model": { enabled: true, api_key: "k", model: "gpt-5.5", providerId: "openai" },
      },
    },
    userConfig: {},
    modelHost: createTestModelHost({
      modelPort: {
        async invoke() {
          invoked = true;
          return {};
        },
      },
      modelSpec: null,
    }),
  };
  refreshTestConfigSnapshot(runtime);
  const [tool] = createWebSearchTool({
    agentContext: { bindings: { tools: [{ name: "do_search_web" }], runtime } },
  });
  const output = await tool.invoke({ query: "q" }).then(
    (value) => String(value),
    (error) => String(error?.message || error),
  );
  assert.equal(invoked, false);
  assert.match(output, /model_web_search\.model is required/);
});

test("do_search_web: search_engine 非 2xx 响应抛带码错误并携带 httpStatus", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ message: "rate limited" }), {
      status: 429,
      headers: { "content-type": "application/json" },
    });
  try {
    await assert.rejects(
      () =>
        searchWithSearchEngine({
          runtime: {},
          toolCfg: {
            enabled: true,
            mode: "search_engine",
            endpoints: { search: { url: "http://search.local/search", body_format: "{}" } },
          },
          query: "noobot",
        }),
      (error) =>
        error.code === "RECOVERABLE_WEB_SEARCH_HTTP_ERROR" &&
        error.fatal === false &&
        error.details.httpStatus === 429,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
