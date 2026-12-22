import OpenAI from "openai";
import type {
  ChatMessage,
  LLMClient,
  LLMRequest,
  LLMResponse,
  StopReason,
  ToolCall,
} from "./types.js";

export const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash";

export interface OpenAIClientOptions {
  /** 不传时读取 DEEPSEEK_API_KEY 环境变量 */
  apiKey?: string;
  /** 默认 https://api.deepseek.com，可用 DEEPSEEK_BASE_URL 覆盖 */
  baseURL?: string;
  /** 默认 deepseek-flash */
  model?: string;
  /** 注入自定义 OpenAI 客户端，主要用于测试 */
  client?: OpenAI;
}

function toOpenAIMessage(
  message: ChatMessage,
): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  switch (message.role) {
    case "system":
      return { role: "system", content: message.content };
    case "user":
      return { role: "user", content: message.content };
    case "assistant":
      if (message.toolCalls && message.toolCalls.length > 0) {
        return {
          role: "assistant",
          content: message.content || null,
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.arguments },
          })),
        };
      }
      return { role: "assistant", content: message.content };
    case "tool":
      return {
        role: "tool",
        tool_call_id: message.toolCallId,
        content: message.content,
      };
  }
}

function mapStopReason(finishReason: string | null | undefined): StopReason {
  switch (finishReason) {
    case "tool_calls":
      return "tool_use";
    case "stop":
      return "end_turn";
    case "length":
      return "max_tokens";
    default:
      return "other";
  }
}

/**
 * 基于 OpenAI SDK 的 LLMClient 实现。
 * 默认指向 DeepSeek 的 OpenAI 兼容接口，也可通过 baseURL / model 换成任意兼容服务。
 */
export class OpenAIClient implements LLMClient {
  readonly model: string;
  private readonly client: OpenAI;

  constructor(options: OpenAIClientOptions = {}) {
    this.model = options.model ?? process.env.DEEPSEEK_MODEL ?? DEFAULT_DEEPSEEK_MODEL;

    if (options.client) {
      this.client = options.client;
      return;
    }

    const apiKey = options.apiKey ?? process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      throw new Error(
        "Missing DeepSeek API key: set DEEPSEEK_API_KEY or pass apiKey to OpenAIClient.",
      );
    }

    this.client = new OpenAI({
      apiKey,
      baseURL: options.baseURL ?? process.env.DEEPSEEK_BASE_URL ?? DEEPSEEK_BASE_URL,
    });
  }

  async chat(request: LLMRequest): Promise<LLMResponse> {
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
    if (request.system) {
      messages.push({ role: "system", content: request.system });
    }
    for (const message of request.messages) {
      messages.push(toOpenAIMessage(message));
    }

    const tools: OpenAI.Chat.Completions.ChatCompletionTool[] | undefined =
      request.tools && request.tools.length > 0
        ? request.tools.map((tool) => ({
            type: "function",
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            },
          }))
        : undefined;

    const completion = await this.client.chat.completions.create({
      model: this.model,
      messages,
      tools,
      max_tokens: request.maxTokens,
      temperature: request.temperature,
      stream: false,
    });

    const choice = completion.choices[0];
    if (!choice) {
      throw new Error("Model returned no choices");
    }

    const toolCalls: ToolCall[] = [];
    for (const call of choice.message.tool_calls ?? []) {
      if (call.type === "function") {
        toolCalls.push({
          id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        });
      }
    }

    return {
      content: choice.message.content ?? "",
      toolCalls,
      stopReason: mapStopReason(choice.finish_reason),
      usage: completion.usage
        ? {
            inputTokens: completion.usage.prompt_tokens,
            outputTokens: completion.usage.completion_tokens,
          }
        : undefined,
    };
  }
}
