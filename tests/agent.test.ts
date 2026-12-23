import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Agent } from "../src/agent.js";
import {
  PlanAndSolveAgent,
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
        stopReason: "tool_use",
      },
      { content: "杭州今天是晴天。", toolCalls: [], stopReason: "end_turn" },
    );
    const events: string[] = [];
    const agent = new Agent({
      client,
      system: "You are helpful",
      tools: [weatherTool],
      onEvent: (event) => {
        events.push(event.type === "assistant" ? "assistant" : "tool_result");
      },
    });

    const answer = await agent.run("杭州天气怎么样？");

    expect(answer).toBe("杭州今天是晴天。");
    expect(client.requests).toHaveLength(2);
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
    expect(events).toEqual(["assistant", "tool_result", "assistant"]);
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
      {
        content: "",
        toolCalls: [
          { id: "call_1", name: "get_weather", arguments: '{"city":"杭州"}' },
        ],
        stopReason: "tool_use",
      },
      { content: "杭州今天是晴天。", toolCalls: [], stopReason: "end_turn" },
    );
    const agent = new ReactAgent({
      client,
      system: "Answer in Chinese.",
      tools: [weatherTool],
    });

    expect(await agent.run("杭州天气怎么样？")).toBe("杭州今天是晴天。");
    expect(client.requests[0]?.system).toContain("ReAct pattern");
    expect(client.requests[0]?.system).toContain("Answer in Chinese.");
    expect(client.requests[1]?.messages.at(-1)).toMatchObject({
      role: "tool",
      name: "get_weather",
      content: '{"city":"杭州","condition":"sunny"}',
    });
  });

  it("uses a plan before solving and incorporates tool observations", async () => {
    const client = new FakeClient(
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
    expect(client.requests[0]?.system).toContain("Plan-and-Solve approach");
    expect(client.requests[0]?.system).toContain("concise, ordered plan");
    expect(client.requests[0]?.system).toContain("Answer in Chinese.");
    expect(client.requests[1]?.messages.at(-1)).toMatchObject({
      role: "tool",
      name: "get_weather",
      content: '{"city":"杭州","condition":"sunny"}',
    });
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
});
