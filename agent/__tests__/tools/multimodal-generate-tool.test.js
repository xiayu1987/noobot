/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { assertToolInputMatchesSchema } from "../../src/runtime/tool-execution/tool-input-validation.js";
import test from "node:test";
import assert from "node:assert/strict";
import { projectToolsForModel } from "../../src/models/tool/model-tool-definition.js";
import { createModelRequestExecutor } from "@noobot/model-runtime";
import { MODEL_CONTEXT_SEQUENCE_POLICY } from "@noobot/model-protocol";

import { createMultimodalGenerationTools } from "../../src/tools/ai-models/multimodal-generate-tool.js";
import { createTestModelHost } from "../helpers/test-model-host.js";
import { refreshTestConfigSnapshot } from "../helpers/test-runtime-context.js";

const IMAGE_PROVIDER_BASE_URL = "https://image-provider.example.test";

function textResponse(body, status) {
  return new Response(body, { status, headers: { "content-type": "text/plain" } });
}

async function rejectUnexpectedFetch() {
  throw new Error("multimodal_gen_img must not fetch when modelPort is injected");
}

function withExecutorModelHost(runtime) {
  const executor = createModelRequestExecutor({
    credentialPort: { resolve: ({ modelSpec }) => modelSpec.api_key },
    providerRuntime: {
      fetchImpl: runtime.sharedTools.fetch,
    },
    clock: { sleep: async () => {} },
  });
  const modelPort = {
    invoke(request) {
      return executor.invoke({
        ...request,
        invocation: {
          requestId: "multimodal-test-request",
          invocationId: "multimodal-test-invocation",
          sessionId: "multimodal-test-session",
          parentSessionId: "",
          dialogProcessId: "multimodal-test-process",
          turnScopeId: "multimodal-test-turn",
          runId: "multimodal-test-run",
          flow: request.invocation.flow,
          purpose: request.invocation.purpose,
          domain: request.invocation.domain,
          contextSequencePolicy: MODEL_CONTEXT_SEQUENCE_POLICY.INDEPENDENT_REQUEST,
        },
      });
    },
  };
  runtime.modelHost = createTestModelHost({ modelPort, modelSpec: null });
  return runtime;
}

function getMultimodalGenerateTool(runtime, name = "multimodal_gen_img") {
  refreshTestConfigSnapshot(runtime);
  const tools = createMultimodalGenerationTools(
    {
      agentContext: { bindings: { tools: [{ name }], runtime } },
    },
    ["image", "video"],
  );
  const tool = tools.find((item) => item?.name === name);
  assert.ok(tool, name);
  return tool;
}

test("multimodal_gen_img: failed image generation returns diagnostics and stable error code", async () => {
  const originalHttpsProxy = process.env.HTTPS_PROXY;
  process.env.HTTPS_PROXY = "http://user:secret@127.0.0.1:7890";
  const runtime = {
    globalConfig: {
      providers: {
        gpt_image_2: {
          enabled: true,
          used_for_conversation: false,
          api_key: "test-key",
          base_url: "https://models.example.com/v1?token=secret",
          model: "gpt-image-2",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          providerId: "gpt_image_2",
          adapterId: "openai-compatible",
          multimodal_generation: {
            support_generation: {
              enabled: true,
              support_scope: ["image"],
              api_type: "openai_images",
            },
          },
        },
      },
    },
    userConfig: {},
    sharedTools: {
      async fetch() {
        return textResponse("WebSocket upgrade required (Upgrade: websocket)", 426);
      },
    },
  };
  const tool = getMultimodalGenerateTool(withExecutorModelHost(runtime));

  try {
    await assert.rejects(
      tool.invoke({
        generation_content: "draw a small red square",
        model_name: "gpt_image_2",
      }),
      (error) => {
        assert.equal(error?.code, "RECOVERABLE_MULTIMODAL_GENERATE_FAILED");
        assert.match(error?.message || "", /WebSocket upgrade required/);
        assert.doesNotMatch(error.message, /更换模型|switch models|check the model/i);
        assert.equal(error?.details?.modelAlias, "gpt_image_2");
        assert.equal(error?.details?.model, "gpt-image-2");
        assert.equal(error?.details?.callMode, "multimodal_generation");
        assert.equal(error?.details?.apiType, undefined);
        assert.equal(error?.details?.baseUrl, "https://models.example.com/v1");
        assert.equal(error?.details?.availableApiTypes, undefined);
        assert.equal(error?.details?.proxyEnv?.HTTPS_PROXY, "http://***:***@127.0.0.1:7890/");
        assert.equal(JSON.stringify(error?.details?.proxyEnv || {}).includes("secret"), false);
        return true;
      },
    );
    for (const [requestUrl, expected] of [
      [`invalid/${"/".repeat(100_000)}x`, `invalid/${"/".repeat(100_000)}x`],
      [`invalid/path${"/".repeat(100_000)}`, "invalid/path"],
      [`invalid/path#${"#".repeat(100_000)}\nprivate`, "invalid/path"],
      ["invalid/path/?token=secret#fragment", "invalid/path"],
      ["https://user:secret@example.test/path///?token=secret", "https://example.test/path"],
    ]) {
      runtime.modelHost = createTestModelHost({
        modelPort: {
          async invoke() {
            throw Object.assign(new Error("Injected generation failure"), {
              requestUrl,
              status: 429,
            });
          },
        },
        modelSpec: null,
      });
      await assert.rejects(
        getMultimodalGenerateTool(runtime).invoke({
          generation_content: "draw a small red square",
          model_name: "gpt_image_2",
        }),
        (error) => {
          assert.equal(error.code, "RECOVERABLE_MULTIMODAL_GENERATE_FAILED");
          assert.equal(error.details.requestUrl, expected);
          assert.equal(error.message, "Injected generation failure");
          return true;
        },
      );
    }
  } finally {
    if (originalHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = originalHttpsProxy;
  }
});

test("multimodal_gen_img: model configuration is the only image API type authority", async () => {
  let modelRequest = null;
  const runtime = {
    globalConfig: {
      providers: {
        gpt_image_2: {
          enabled: true,
          used_for_conversation: false,
          api_key: "test-key",
          base_url: "https://models.example.com/v1",
          model: "gpt-image-2",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          providerId: "gpt_image_2",
          adapterId: "openai-compatible",
          multimodal_generation: {
            support_generation: {
              enabled: true,
              support_scope: ["image"],
              api_type: "openai_images",
            },
          },
        },
      },
    },
    userConfig: {},
    modelHost: createTestModelHost({
      modelPort: {
        async invoke(request) {
          modelRequest = request;
          return {
            result: {
              rawText: "",
              artifacts: [
                { fileName: "generated.png", mimeType: "image/png", contentBase64: "AA==" },
              ],
            },
          };
        },
      },
      modelSpec: null,
    }),
    sharedTools: { fetch: rejectUnexpectedFetch },
  };
  const tool = getMultimodalGenerateTool(runtime);

  assert.equal("api_type" in tool.schema.shape, false);
  const parameters = projectToolsForModel([tool])[0].function.parameters;
  assert.equal(parameters.type, "object");
  assert.equal(parameters.additionalProperties, false);
  for (const key of ["oneOf", "anyOf", "allOf", "if", "then", "else"]) {
    assert.equal(key in parameters, false);
  }
  assert.deepEqual(parameters.required, ["generation_content"]);
  const videoTool = getMultimodalGenerateTool(runtime, "multimodal_gen_vid");
  const keys = (t) =>
    Object.keys(projectToolsForModel([t])[0].function.parameters.properties).sort();
  assert.deepEqual(keys(tool), [
    "complexity",
    "generation_content",
    "image_urls",
    "model_name",
    "n",
    "quality",
    "resolution",
    "size",
  ]);
  assert.deepEqual(keys(videoTool), [
    "aspect_ratio",
    "duration",
    "generation_content",
    "image_urls",
    "model_name",
    "resolution",
  ]);
  assert.throws(
    () =>
      assertToolInputMatchesSchema(
        tool,
        { generation_content: "draw", duration: 1, aspect_ratio: "" },
        runtime,
      ),
    /duration.*aspect_ratio/,
  );
  assert.throws(
    () =>
      assertToolInputMatchesSchema(
        videoTool,
        { generation_content: "fly", aspect_ratio: "bad" },
        runtime,
      ),
    /aspect_ratio.*16:9/,
  );
  assert.throws(
    () =>
      assertToolInputMatchesSchema(tool, { generation_content: "draw", image_urls: [""] }, runtime),
    /image_urls\.0.*(non-empty|非空)/,
  );
  const video = {
    generation_content: "fly",
    duration: 5,
    aspect_ratio: "16:9",
    resolution: "720p",
  };
  assert.deepEqual(videoTool.schema.parse(video), video);
  for (const option of [
    { n: 2 },
    { quality: "high" },
    { complexity: "low" },
    { size: "1024x1024" },
  ]) {
    assert.equal(videoTool.schema.safeParse({ ...video, ...option }).success, false);
  }
  for (const option of [{ duration: 5 }, { aspect_ratio: "16:9" }]) {
    const result = tool.schema.safeParse({ generation_content: "draw", ...option });
    assert.equal(result.success, false);
    assert.equal(result.error.issues.length, 1);
  }
  for (const input of [
    { generation_content: "draw", unknown: true },
    { generation_content: "draw", output_type: "audio" },
    { generation_content: "draw", n: 11 },
    { ...video, duration: 0 },
    { ...video, aspect_ratio: "invalid" },
    { ...video, aspect_ratio: "  " },
    { generation_content: "draw", image_urls: [""] },
  ]) {
    await assert.rejects((input.generation_content === "fly" ? videoTool : tool).invoke(input));
  }
  assert.equal(modelRequest, null);
  runtime.globalConfig.providers.chat_only = {
    ...runtime.globalConfig.providers.gpt_image_2,
    multimodal_generation: { support_generation: { enabled: false, support_scope: [] } },
  };
  runtime.globalConfig.multimodal = { generation: { default_models: { image: "chat_only" } } };
  for (const locale of ["zh-CN", "en-US"]) {
    runtime.runConfig = { locale };
    const imageTool = getMultimodalGenerateTool(runtime);
    const description = imageTool.schema.shape.size.description;
    assert.throws(
      () => assertToolInputMatchesSchema(imageTool, { generation_content: "draw", n: 11 }, runtime),
      locale === "zh-CN" ? /n: .*整数/ : /n: .*integer/,
    );
    const localizedVideo = getMultimodalGenerateTool(runtime, "multimodal_gen_vid");
    assert.throws(
      () => assertToolInputMatchesSchema(localizedVideo, { ...video, duration: 0 }, runtime),
      locale === "zh-CN" ? /duration: .*正整数/ : /duration: .*integer/,
    );
    assert.match(description, locale === "zh-CN" ? /所选模型/ : /selected model/);
    assert.doesNotMatch(description, /chat_only|openai_images|Configured default/);
  }
  await assert.rejects(
    getMultimodalGenerateTool(runtime).invoke({ generation_content: "draw a bird" }),
    /chat_only/,
  );
  assert.equal(modelRequest, null);
  const result = JSON.parse(
    await getMultimodalGenerateTool(runtime).invoke({
      generation_content: "draw a bird",
      model_name: "gpt_image_2",
      size: "1024x1024",
    }),
  );
  assert.equal(result.ok, true);
  assert.equal("apiType" in modelRequest.operation.options, false);
  assert.equal(
    modelRequest.model.multimodal_generation.support_generation.api_type,
    "openai_images",
  );
});

test("multimodal_gen_img: an unknown requested model is rejected before capability resolution", async () => {
  const runtime = {
    globalConfig: {
      providers: {
        configured_image: {
          enabled: true,
          used_for_conversation: false,
          api_key: "test-key",
          base_url: "https://models.example.com/v1",
          model: "configured-image",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          multimodal_generation: {
            support_generation: {
              enabled: true,
              support_scope: ["image"],
              api_type: "openai_images",
            },
          },
        },
      },
    },
    userConfig: {},
    modelHost: createTestModelHost({
      modelPort: { invoke: async () => ({ result: {} }) },
      modelSpec: null,
    }),
    sharedTools: { fetch: rejectUnexpectedFetch },
  };
  const tool = getMultimodalGenerateTool(runtime);

  await assert.rejects(
    tool.invoke({
      generation_content: "draw a test image",
      model_name: "gpt-image-1",
    }),
    (error) => {
      assert.equal(error?.code, "RECOVERABLE_MODEL_NOT_FOUND");
      assert.match(error?.message || "", /gpt-image-1/);
      assert.equal(error?.details?.requestedModel, "gpt-image-1");
      assert.equal(error.details.configIssues.length, 1);
      return true;
    },
  );
});

test("multimodal_gen_img: canonical provider merge preserves Windows default image capability", async () => {
  let modelRequest = null;
  const modelAlias = ["gpt", "5", "6", "sol"].join("_");
  const runtime = {
    globalConfig: {
      multimodal: { generation: { default_models: { image: modelAlias } } },
      providers: {
        [modelAlias]: {
          enabled: true,
          used_for_conversation: true,
          api_key: "test-key",
          base_url: `${IMAGE_PROVIDER_BASE_URL}/chatgpt/v1`,
          model: "gpt-5.6-sol",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          multimodal_generation: {
            support_generation: {
              enabled: true,
              support_scope: ["image"],
              api_type: "openai_images",
            },
          },
        },
      },
    },
    userConfig: {
      providers: {
        [modelAlias]: {
          multimodal_generation: {
            support_generation: { api_type: "openai_images" },
          },
        },
      },
    },
    modelHost: createTestModelHost({
      modelPort: {
        async invoke(request) {
          modelRequest = request;
          return {
            result: {
              rawText: "",
              artifacts: [
                { fileName: "generated.png", mimeType: "image/png", contentBase64: "AA==" },
              ],
            },
          };
        },
      },
      modelSpec: null,
    }),
    sharedTools: { fetch: rejectUnexpectedFetch },
  };
  const tool = getMultimodalGenerateTool(runtime);

  const result = JSON.parse(
    await tool.invoke({
      generation_content:
        "A minimal flat blue square icon with a white check mark, no text, for a tool connectivity test.",
      image_urls: [],
      model_name: "",
      n: 1,
      quality: "standard",
      size: "1024x1024",
    }),
  );

  assert.equal(result.ok, true);
  assert.equal(modelRequest.model.alias, modelAlias);
  assert.equal("apiType" in modelRequest.operation.options, false);
  assert.equal(
    modelRequest.model.multimodal_generation.support_generation.api_type,
    "openai_images",
  );
});

test("multimodal_gen_img: Native generation completion without an image artifact is a failure", async () => {
  const runtime = {
    globalConfig: {
      providers: {
        image_model: {
          enabled: true,
          used_for_conversation: false,
          api_key: "test-key",
          base_url: "https://models.example.com/v1",
          model: "image-model",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          multimodal_generation: {
            support_generation: {
              enabled: true,
              support_scope: ["image"],
              api_type: "openai_images",
            },
          },
        },
      },
    },
    userConfig: {},
    modelHost: createTestModelHost({
      modelPort: {
        async invoke() {
          return { result: { rawText: "prompt only", artifacts: [] } };
        },
      },
      modelSpec: null,
    }),
    sharedTools: { fetch: rejectUnexpectedFetch },
  };
  const tool = getMultimodalGenerateTool(runtime);
  await assert.rejects(
    tool.invoke({ generation_content: "draw a bird", model_name: "image_model" }),
    (error) => error?.code === "RECOVERABLE_MULTIMODAL_GENERATE_FAILED",
  );
});

test("multimodal_gen_vid: native video uses the configured video model and returns an attachment", async () => {
  const calls = [];
  const runtime = {
    globalConfig: {
      multimodal: { generation: { default_models: { video: "video_model" } } },
      providers: {
        video_model: {
          enabled: true,
          used_for_conversation: false,
          model: "grok-imagine-video-1.5",
          api_key: "private",
          base_url: "https://video.example.test/v1",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none"],
          multimodal_generation: {
            support_generation: { enabled: true, support_scope: ["video"], api_type: "xai_video" },
          },
        },
      },
    },
    userConfig: {},
    sharedTools: {
      fetch: async (url, init) => {
        calls.push({ url: String(url), ...init });
        if (String(url).endsWith("videos/generations")) return Response.json({ request_id: "v1" });
        if (String(url).endsWith("videos/v1"))
          return Response.json({
            status: "done",
            video: { url: "https://cdn.example.test/a.mp4" },
          });
        return new Response(new Uint8Array([1, 2]), { headers: { "content-type": "video/mp4" } });
      },
    },
  };
  const tool = getMultimodalGenerateTool(withExecutorModelHost(runtime), "multimodal_gen_vid");
  const result = JSON.parse(
    await tool.invoke({
      generation_content: "a bird flies",
      duration: 5,
      aspect_ratio: "16:9",
      resolution: "720p",
      image_urls: ["https://cdn.example.test/bird.png"],
    }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.summary.generated_video_count, 1);
  assert.equal(result.summary.task_id, "v1");
  assert.equal(result.outputArtifacts[0].mimeType, "video/mp4");
  assert.equal(result.outputArtifacts[0].contentBase64, "AQI=");
  assert.equal(calls[2].headers, undefined);
  assert.deepEqual(JSON.parse(calls[0].body), {
    model: "grok-imagine-video-1.5",
    prompt: "a bird flies",
    duration: 5,
    aspect_ratio: "16:9",
    resolution: "720p",
    image: { url: "https://cdn.example.test/bird.png" },
  });
});

test("downloaded images without a MIME declaration use the response media type and extension", async () => {
  const { materializeGenerationAttachments } =
    await import("../../src/tools/ai-models/generation-artifacts.js");
  const artifacts = [
    { fileName: "generated_image_1", mimeType: null, url: "https://cdn.example.test/image.png" },
  ];
  const read = (mime) =>
    materializeGenerationAttachments(artifacts, {
      modality: "image",
      abortSignal: new AbortController().signal,
      fetchImpl: async () =>
        new Response(new Uint8Array([1, 2]), { headers: { "content-type": mime } }),
    });
  assert.deepEqual(await read("image/webp; test=1"), [
    {
      type: "attachment_bytes",
      name: "generated_image_1.webp",
      mimeType: "image/webp",
      contentBase64: "AQI=",
    },
  ]);
  await assert.rejects(read("text/html"), /generated media/);
  await assert.rejects(read("video/mp4"), /requested type/);
});

test("generated attachments reject a declared MIME mismatch and stop on cancellation", async () => {
  const { materializeGenerationAttachments } =
    await import("../../src/tools/ai-models/generation-artifacts.js");
  const artifacts = [
    { fileName: "a.mp4", mimeType: "video/mp4", url: "https://cdn.example.test/a.mp4" },
  ];
  await assert.rejects(
    materializeGenerationAttachments(artifacts, {
      modality: "video",
      abortSignal: new AbortController().signal,
      fetchImpl: async () =>
        new Response("error page", { headers: { "content-type": "text/html" } }),
    }),
    /MIME mismatch/,
  );
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  await assert.rejects(
    materializeGenerationAttachments(artifacts, {
      modality: "video",
      abortSignal: controller.signal,
      fetchImpl: async () => assert.fail("cancelled generation must not download"),
    }),
    /cancelled/,
  );
});
