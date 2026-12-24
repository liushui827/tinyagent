import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Agent } from "../src/agent.js";
import {
  type AgentEvent,
  PlanAndSolveAgent,
  ReflectionAgent,
  ReactAgent,
  createAgent,
} from "../src/agents/index.js";
import type { LLMClient, LLMRequest, LLMResponse } from "../src/llm/types.js";
import { defineTool } from "../src/tools/index.js";

class FakeClient implements LLMClient {
  readonly requests: LLMRequest[] = [];
  private readonly responses: LLMResponse[];

  constructor(...responses: LLMResponse[]) {
    this.responses = responses;
  }

  async chat(request: LLMRequest): Promise<LLMResponse> {
    this.requests.push(structuredClone(request));
    const next = this.responses.shift();
    if (!next) throw new Error("No scripted response left");
    return next;
  }
}

const weatherTool = defineTool({
  name: "get_weather",
  description: "Get weather for a city",
  schema: z.object({ city: z.string() }),
  execute({ city }) {
    return JSON.stringify({ city, condition: "sunny" });
  },
});

describe("Agent", () => {
  it("executes tool calls and returns the final answer", async () => {
    const client = new FakeClient(
      {
        content: "",
        toolCalls: [
          { id: "call_1", name: "get_weather", arguments: '{"city":"杭州"}' },
        ],
        reasoningItems: [
          {
            type: "reasoning",
            id: "rs_tool",
            summary: [],
            content: [{ type: "reasoning_text", text: "先获取实时天气。" }],
            status: "completed",
          },
        ],
        stopReason: "tool_use",
      },
      { content: "杭州今天是晴天。", toolCalls: [], stopReason: "end_turn" },
    );
    const events: AgentEvent[] = [];
    const agent = new Agent({
      client,
      system: "You are helpful",
      tools: [weatherTool],
      onEvent: (event) => {
        events.push(event);
      },
    });

    const answer = await agent.run("杭州天气怎么样？");

    expect(answer).toBe("杭州今天是晴天。");
    expect(client.requests).toHaveLength(2);
    expect(client.requests[1]?.messages).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        reasoningItems: [
          expect.objectContaining({
            id: "rs_tool",
            content: [{ type: "reasoning_text", text: "先获取实时天气。" }],
          }),
        ],
      }),
    );
    expect(client.requests[0]?.system).toBe("You are helpful");
    expect(client.requests[0]?.tools).toEqual([
      {
        name: "get_weather",
        description: "Get weather for a city",
        parameters: {
          type: "object",
          properties: { city: { type: "string" } },
          required: ["city"],
          additionalProperties: false,
        },
      },
    ]);

    const secondMessages = client.requests[1]?.messages ?? [];
    expect(secondMessages.at(-1)).toEqual({
      role: "tool",
      toolCallId: "call_1",
      name: "get_weather",
      content: '{"city":"杭州","condition":"sunny"}',
    });
    expect(events.map((event) => event.type)).toEqual([
      "llm_request",
      "llm_response",
      "assistant",
      "tool_call",
      "tool_result",
      "llm_request",
      "llm_response",
      "assistant",
    ]);
    expect(events[0]).toMatchObject({
      type: "llm_request",
      requestId: 1,
      request: { system: "You are helpful" },
    });
    expect(events[1]).toMatchObject({
      type: "llm_response",
      requestId: 1,
      response: { stopReason: "tool_use" },
    });
    expect(events[3]).toMatchObject({
      type: "tool_call",
      requestId: 1,
      toolCallId: "call_1",
      name: "get_weather",
      arguments: '{"city":"杭州"}',
    });
    expect(events[4]).toMatchObject({
      type: "tool_result",
      requestId: 1,
      durationMs: expect.any(Number),
      content: '{"city":"杭州","condition":"sunny"}',
    });
  });

  it("returns errors to the model for unknown tools and invalid arguments", async () => {
    const client = new FakeClient(
      {
        content: "",
        toolCalls: [
          { id: "c1", name: "missing_tool", arguments: "{}" },
          { id: "c2", name: "get_weather", arguments: "{not json" },
          { id: "c3", name: "get_weather", arguments: '{"city":123}' },
        ],
        stopReason: "tool_use",
      },
      { content: "done", toolCalls: [], stopReason: "end_turn" },
    );
    const agent = new Agent({ client, tools: [weatherTool] });

    expect(await agent.run("hi")).toBe("done");

    const toolMessages = (client.requests[1]?.messages ?? []).filter(
      (m) => m.role === "tool",
    );
    expect(toolMessages).toHaveLength(3);
    expect(toolMessages[0]).toMatchObject({
      toolCallId: "c1",
      isError: true,
      content: expect.stringContaining("unknown tool"),
    });
    expect(toolMessages[1]).toMatchObject({
      toolCallId: "c2",
      isError: true,
      content: expect.stringContaining("invalid JSON"),
    });
    expect(toolMessages[2]).toMatchObject({
      toolCallId: "c3",
      isError: true,
      content: expect.stringContaining("city"),
    });
  });

  it("runs ReAct tool calls and incorporates tool observations", async () => {
    const client = new FakeClient(
      { content: "需要先查询杭州的天气。", toolCalls: [], stopReason: "end_turn" },
      {
        content: "",
        toolCalls: [
          { id: "call_1", name: "get_weather", arguments: '{"city":"杭州"}' },
        ],
        stopReason: "tool_use",
      },
      { content: "天气工具返回了晴天。", toolCalls: [], stopReason: "end_turn" },
      { content: "杭州今天是晴天。", toolCalls: [], stopReason: "end_turn" },
    );
    const agent = new ReactAgent({
      client,
      system: "Answer in Chinese.",
      tools: [weatherTool],
    });

    expect(await agent.run("杭州天气怎么样？")).toBe("杭州今天是晴天。");
    expect(client.requests).toHaveLength(4);
    expect(client.requests[0]?.system).toContain("思考阶段");
    expect(client.requests[0]?.system).toContain("Answer in Chinese.");
    expect(client.requests[0]?.tools).toEqual([
      expect.objectContaining({ name: "get_weather" }),
    ]);
    expect(client.requests[1]?.system).toContain("行动阶段");
    expect(client.requests[1]?.system).toContain("Answer in Chinese.");
    expect(client.requests[1]?.tools).toEqual([
      expect.objectContaining({ name: "get_weather" }),
    ]);
    expect(client.requests[1]?.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: "需要先查询杭州的天气。",
    });
    expect(client.requests[2]?.messages.at(-1)).toMatchObject({
      role: "tool",
      name: "get_weather",
      content: '{"city":"杭州","condition":"sunny"}',
    });
    expect(client.requests[3]?.messages).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        content: "天气工具返回了晴天。",
      }),
    );
  });

  it("continues the ReAct cycle using each tool result as an observation", async () => {
    const lookupTool = defineTool({
      name: "lookup_city",
      description: "Look up a city's country",
      schema: z.object({ city: z.string() }),
      execute({ city }) {
        return JSON.stringify({ city, country: "China" });
      },
    });
    const client = new FakeClient(
      { content: "先查出杭州所在的国家。", toolCalls: [], stopReason: "end_turn" },
      {
        content: "",
        toolCalls: [
          { id: "call_1", name: "lookup_city", arguments: '{"city":"杭州"}' },
        ],
        stopReason: "tool_use",
      },
      { content: "已观察到杭州位于中国，现在查询天气。", toolCalls: [], stopReason: "end_turn" },
      {
        content: "",
        toolCalls: [
          { id: "call_2", name: "get_weather", arguments: '{"city":"杭州"}' },
        ],
        stopReason: "tool_use",
      },
      { content: "天气查询结果是晴天。", toolCalls: [], stopReason: "end_turn" },
      { content: "杭州位于中国，今天是晴天。", toolCalls: [], stopReason: "end_turn" },
    );
    const agent = new ReactAgent({
      client,
      tools: [lookupTool, weatherTool],
    });

    expect(await agent.run("查明杭州所在国家并告诉我天气。")).toBe(
      "杭州位于中国，今天是晴天。",
    );
    expect(client.requests).toHaveLength(6);
    expect(client.requests[0]?.tools).toEqual([
      expect.objectContaining({ name: "lookup_city" }),
      expect.objectContaining({ name: "get_weather" }),
    ]);
    expect(client.requests[1]?.tools).toEqual([
      expect.objectContaining({ name: "lookup_city" }),
      expect.objectContaining({ name: "get_weather" }),
    ]);
    expect(client.requests[2]?.messages).toContainEqual(
      expect.objectContaining({
        role: "tool",
        toolCallId: "call_1",
        name: "lookup_city",
        content: '{"city":"杭州","country":"China"}',
      }),
    );
    expect(client.requests[3]?.messages).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        content: "已观察到杭州位于中国，现在查询天气。",
      }),
    );
    expect(client.requests[3]?.messages).toContainEqual(
      expect.objectContaining({
        role: "tool",
        toolCallId: "call_1",
        content: '{"city":"杭州","country":"China"}',
      }),
    );
    expect(client.requests[4]?.messages.at(-1)).toMatchObject({
      role: "tool",
      toolCallId: "call_2",
      name: "get_weather",
      content: '{"city":"杭州","condition":"sunny"}',
    });
    expect(client.requests[5]?.messages).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        content: "天气查询结果是晴天。",
      }),
    );
  });

  it("executes tool calls returned during the ReAct thought phase", async () => {
    const client = new FakeClient(
      {
        content: "",
        toolCalls: [
          { id: "call_1", name: "get_weather", arguments: '{"city":"杭州"}' },
        ],
        stopReason: "tool_use",
      },
      { content: "工具观察显示杭州天气晴朗。", toolCalls: [], stopReason: "end_turn" },
      { content: "杭州今天是晴天。", toolCalls: [], stopReason: "end_turn" },
    );
    const agent = new ReactAgent({ client, tools: [weatherTool] });

    expect(await agent.run("杭州天气怎么样？")).toBe("杭州今天是晴天。");
    expect(client.requests).toHaveLength(3);
    expect(client.requests[0]?.tools).toEqual([
      expect.objectContaining({ name: "get_weather" }),
    ]);
    expect(client.requests[1]?.messages.at(-1)).toMatchObject({
      role: "tool",
      toolCallId: "call_1",
      name: "get_weather",
      content: '{"city":"杭州","condition":"sunny"}',
    });
  });

  it("counts ReAct thought and action requests toward maxSteps", async () => {
    const client = new FakeClient({
      content: "需要查询天气。",
      toolCalls: [],
      stopReason: "end_turn",
    });
    const agent = new ReactAgent({ client, maxSteps: 1 });

    await expect(agent.run("杭州天气怎么样？")).rejects.toThrow("max steps");
    expect(client.requests).toHaveLength(1);
    expect(client.requests[0]?.tools).toBeUndefined();
  });

  it("uses a plan before solving and incorporates tool observations", async () => {
    const client = new FakeClient(
      {
        content: "1. 查询杭州天气。\n2. 根据查询结果回答。",
        reasoningItems: [
          {
            type: "reasoning",
            id: "rs_plan",
            summary: [],
            content: [{ type: "reasoning_text", text: "先确认地点和天气。" }],
            status: "completed",
          },
        ],
        toolCalls: [],
        stopReason: "end_turn",
      },
      {
        content: "",
        toolCalls: [
          { id: "call_1", name: "get_weather", arguments: '{"city":"杭州"}' },
        ],
        stopReason: "tool_use",
      },
      { content: "杭州今天是晴天。", toolCalls: [], stopReason: "end_turn" },
    );
    const agent = new PlanAndSolveAgent({
      client,
      system: "Answer in Chinese.",
      tools: [weatherTool],
    });

    expect(await agent.run("杭州天气怎么样？")).toBe("杭州今天是晴天。");
    expect(client.requests).toHaveLength(3);
    expect(client.requests[0]?.system).toContain("规划阶段");
    expect(client.requests[0]?.system).toContain("Answer in Chinese.");
    expect(client.requests[0]?.tools).toBeUndefined();
    expect(client.requests[1]?.system).toContain("执行阶段");
    expect(client.requests[1]?.system).toContain("Answer in Chinese.");
    expect(client.requests[1]?.tools).toEqual([
      expect.objectContaining({ name: "get_weather" }),
    ]);
    expect(client.requests[1]?.messages).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        content: "1. 查询杭州天气。\n2. 根据查询结果回答。",
        reasoningItems: [
          expect.objectContaining({
            id: "rs_plan",
            content: [{ type: "reasoning_text", text: "先确认地点和天气。" }],
          }),
        ],
      }),
    );
    expect(client.requests[2]?.messages.at(-1)).toMatchObject({
      role: "tool",
      name: "get_weather",
      content: '{"city":"杭州","condition":"sunny"}',
    });
  });

  it("counts the planning request toward maxSteps", async () => {
    const client = new FakeClient({
      content: "1. Find the answer.",
      toolCalls: [],
      stopReason: "end_turn",
    });
    const agent = new PlanAndSolveAgent({ client, maxSteps: 1 });

    await expect(agent.run("question")).rejects.toThrow("max steps");
    expect(client.requests).toHaveLength(1);
  });

  it("rejects a planner response that does not contain a text-only plan", async () => {
    const client = new FakeClient({
      content: "",
      toolCalls: [{ id: "c1", name: "get_weather", arguments: '{"city":"杭州"}' }],
      stopReason: "tool_use",
    });
    const agent = new PlanAndSolveAgent({ client, tools: [weatherTool] });

    await expect(agent.run("杭州天气怎么样？")).rejects.toThrow(
      "planner returned tool calls",
    );
    expect(client.requests).toHaveLength(1);
    expect(client.requests[0]?.tools).toBeUndefined();
  });

  it("reviews and revises its answer while incorporating tool observations", async () => {
    const client = new FakeClient(
      {
        content: "",
        toolCalls: [
          { id: "call_1", name: "get_weather", arguments: '{"city":"杭州"}' },
        ],
        stopReason: "tool_use",
      },
      { content: "杭州今天晴朗。", toolCalls: [], stopReason: "end_turn" },
      { content: "天气表述准确，简洁且直接回应了问题。", toolCalls: [], stopReason: "end_turn" },
      { content: "杭州今天是晴天。", toolCalls: [], stopReason: "end_turn" },
    );
    const agent = new ReflectionAgent({
      client,
      system: "Answer in Chinese.",
      tools: [weatherTool],
    });

    expect(await agent.run("杭州天气怎么样？")).toBe("杭州今天是晴天。");
    expect(client.requests).toHaveLength(4);
    expect(client.requests[0]?.system).toContain("起草—审查—修订");
    expect(client.requests[0]?.system).toContain("Answer in Chinese.");
    expect(client.requests[0]?.messages.at(-1)?.content).toContain("起草答案");
    expect(client.requests[1]?.messages.at(-1)).toMatchObject({
      role: "tool",
      name: "get_weather",
      content: '{"city":"杭州","condition":"sunny"}',
    });
    expect(client.requests[2]?.messages.at(-1)?.content).toContain("审查上面的草案");
    expect(client.requests[3]?.messages.at(-1)?.content).toContain("修订草案");
    expect(client.requests[3]?.messages).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        content: "天气表述准确，简洁且直接回应了问题。",
      }),
    );
  });

  it("applies maxSteps across all reflection stages", async () => {
    const client = new FakeClient(
      { content: "draft", toolCalls: [], stopReason: "end_turn" },
      { content: "review", toolCalls: [], stopReason: "end_turn" },
    );
    const agent = new ReflectionAgent({ client, maxSteps: 2 });

    await expect(agent.run("question")).rejects.toThrow("max steps");
    expect(client.requests).toHaveLength(2);
  });

  it("creates the requested agent type", () => {
    const client = new FakeClient({
      content: "done",
      toolCalls: [],
      stopReason: "end_turn",
    });

    expect(createAgent("basic", { client })).toBeInstanceOf(Agent);
    expect(createAgent("react", { client })).toBeInstanceOf(ReactAgent);
    expect(createAgent("plan-and-solve", { client })).toBeInstanceOf(
      PlanAndSolveAgent,
    );
    expect(createAgent("reflection", { client })).toBeInstanceOf(ReflectionAgent);
  });

  it("throws when maxSteps is exceeded", async () => {
    const loopResponse: LLMResponse = {
      content: "",
      toolCalls: [{ id: "c1", name: "get_weather", arguments: '{"city":"杭州"}' }],
      stopReason: "tool_use",
    };
    const client = new FakeClient(loopResponse, loopResponse);
    const agent = new Agent({ client, tools: [weatherTool], maxSteps: 2 });

    await expect(agent.run("loop")).rejects.toThrow("max steps");
  });

  it("emits a trace event when a model request fails", async () => {
    const client: LLMClient = {
      async chat() {
        throw new Error("model unavailable");
      },
    };
    const events: AgentEvent[] = [];
    const agent = new Agent({
      client,
      onEvent: (event) => events.push(event),
    });

    await expect(agent.run("hello")).rejects.toThrow("model unavailable");
    expect(events.map((event) => event.type)).toEqual([
      "llm_request",
      "llm_error",
    ]);
    expect(events[1]).toMatchObject({
      type: "llm_error",
      requestId: 1,
      error: "model unavailable",
      durationMs: expect.any(Number),
    });
  });
});
