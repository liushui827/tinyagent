import { describe, expect, it } from "vitest";
import type OpenAI from "openai";
import { DeepSeekClient } from "../src/llm/deepseek.js";
import type { LLMRequest } from "../src/llm/types.js";

describe("DeepSeekClient", () => {
  it("maps neutral requests and responses to/from the Responses API", async () => {
    const captured: Record<string, unknown>[] = [];
    const fakeClient = {
      responses: {
        create: async (params: Record<string, unknown>) => {
          captured.push(params);
          return {
            status: "completed",
            output: [
              {
                type: "reasoning",
                id: "rs_1",
                summary: [],
                content: [{ type: "reasoning_text", text: "先查询天气。" }],
                encrypted_content: "encrypted-reasoning",
                status: "completed",
              },
              {
                type: "function_call",
                id: "fc_1",
                call_id: "call_1",
                name: "get_weather",
                arguments: '{"city":"杭州"}',
                status: "completed",
              },
            ],
            output_text: "",
            usage: { input_tokens: 10, output_tokens: 5 },
          };
        },
      },
    };

    const client = new DeepSeekClient({
      client: fakeClient as unknown as OpenAI,
      model: "deepseek-flash",
    });

    const request: LLMRequest = {
      system: "sys",
      tools: [{ name: "get_weather", description: "weather", parameters: { type: "object" } }],
      messages: [
        { role: "user", content: "天气？" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_0", name: "get_weather", arguments: "{}" }],
        },
        { role: "tool", toolCallId: "call_0", name: "get_weather", content: "ok" },
      ],
    };

    const response = await client.chat(request);

    expect(client.model).toBe("deepseek-flash");
    expect(captured[0]).toMatchObject({
      model: "deepseek-flash",
      instructions: "sys",
      input: [
        { role: "user", content: "天气？" },
        { type: "function_call", call_id: "call_0", name: "get_weather", arguments: "{}" },
        { type: "function_call_output", call_id: "call_0", output: "ok" },
      ],
      tools: [
        {
          type: "function",
          name: "get_weather",
          description: "weather",
          parameters: { type: "object" },
          strict: null,
        },
      ],
    });

    expect(response).toEqual({
      content: "",
      toolCalls: [
        { id: "call_1", name: "get_weather", arguments: '{"city":"杭州"}' },
      ],
      reasoningItems: [
        {
          type: "reasoning",
          id: "rs_1",
          summary: [],
          content: [{ type: "reasoning_text", text: "先查询天气。" }],
          encrypted_content: "encrypted-reasoning",
          status: "completed",
        },
      ],
      stopReason: "tool_use",
      usage: { inputTokens: 10, outputTokens: 5 },
    });

    await client.chat({
      messages: [
        {
          role: "assistant",
          content: "",
          reasoningItems: response.reasoningItems,
          toolCalls: response.toolCalls,
        },
        { role: "tool", toolCallId: "call_1", name: "get_weather", content: "晴" },
      ],
    });
    expect(captured[1]?.input).toEqual([
      response.reasoningItems?.[0],
      {
        type: "function_call",
        call_id: "call_1",
        name: "get_weather",
        arguments: '{"city":"杭州"}',
      },
      { type: "function_call_output", call_id: "call_1", output: "晴" },
    ]);
  });

  it("throws a helpful error when no API key is configured", () => {
    const previous = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      expect(() => new DeepSeekClient({})).toThrow("DEEPSEEK_API_KEY");
    } finally {
      if (previous !== undefined) process.env.DEEPSEEK_API_KEY = previous;
    }
  });
});
