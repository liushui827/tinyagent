import { describe, expect, it } from "vitest";
import type OpenAI from "openai";
import { OpenAIClient } from "../src/llm/openai.js";
import type { LLMRequest } from "../src/llm/types.js";

describe("OpenAIClient", () => {
  it("maps neutral requests and responses to/from the OpenAI SDK", async () => {
    const captured: Record<string, unknown>[] = [];
    const fakeClient = {
      chat: {
        completions: {
          create: async (params: Record<string, unknown>) => {
            captured.push(params);
            return {
              choices: [
                {
                  finish_reason: "tool_calls",
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: "call_1",
                        type: "function",
                        function: { name: "get_weather", arguments: '{"city":"杭州"}' },
                      },
                    ],
                  },
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 5 },
            };
          },
        },
      },
    };

    const client = new OpenAIClient({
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
      stream: false,
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "天气？" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_0",
              type: "function",
              function: { name: "get_weather", arguments: "{}" },
            },
          ],
        },
        { role: "tool", tool_call_id: "call_0", content: "ok" },
      ],
      tools: [
        {
          type: "function",
          function: { name: "get_weather", description: "weather", parameters: { type: "object" } },
        },
      ],
    });

    expect(response).toEqual({
      content: "",
      toolCalls: [
        { id: "call_1", name: "get_weather", arguments: '{"city":"杭州"}' },
      ],
      stopReason: "tool_use",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
  });

  it("throws a helpful error when no API key is configured", () => {
    const previous = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      expect(() => new OpenAIClient({})).toThrow("DEEPSEEK_API_KEY");
    } finally {
      if (previous !== undefined) process.env.DEEPSEEK_API_KEY = previous;
    }
  });
});
