import OpenAI from "openai";
import type {
  ResponseInputItem,
  Tool,
} from "openai/resources/responses/responses.js";
import type {
  ChatMessage,
  LLMClient,
  LLMReasoningItem,
  LLMRequest,
  LLMResponse,
  StopReason,
  ToolCall,
} from "./types.js";

export const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash";

export interface DeepSeekClientOptions {
  /** 不传时读取 DEEPSEEK_API_KEY 环境变量 */
  apiKey?: string;
  /** 默认 https://api.deepseek.com，可用 DEEPSEEK_BASE_URL 覆盖 */
  baseURL?: string;
  /** 默认 deepseek-flash */
  model?: string;
  /** 注入自定义 OpenAI 客户端，主要用于测试 */
  client?: OpenAI;
}

function hasReasoningText(item: LLMReasoningItem): boolean {
  return (item.content ?? []).some(
    (part) => part.type === "reasoning_text" && part.text.length > 0,
  );
}

interface ToResponsesInputOptions {
  /**
   * DeepSeek 思考模式 + tools 时，当前轮次的每个 assistant step 必须以
   * 含明文 reasoning_text 的 reasoning 项开头，否则返回 400。
   */
  requireReasoning: boolean;
  nextPlaceholderId: () => string;
}

function toResponsesInput(
  message: ChatMessage,
  options: ToResponsesInputOptions,
): ResponseInputItem[] {
  switch (message.role) {
    case "system":
      return [{ role: "system", content: message.content }];
    case "user":
      return [{ role: "user", content: message.content }];
    case "assistant": {
      const items: ResponseInputItem[] = [];
      const reasoningItems = (message.reasoningItems ?? []).filter(hasReasoningText);
      if (reasoningItems.length > 0) {
        items.push(...reasoningItems);
      } else if (options.requireReasoning && message.content) {
        // 模型偶尔会返回没有 reasoning 项的 turn（例如直接给出最终回答），
        // 回传时必须补一个非空占位 reasoning_text，避免 DeepSeek 400。
        // 只有 function_call 没有文本的 step 不需要补。
        items.push({
          type: "reasoning",
          id: options.nextPlaceholderId(),
          summary: [],
          content: [{ type: "reasoning_text", text: " " }],
          status: "completed",
        });
      }
      if (message.content) {
        items.push({ role: "assistant", content: message.content });
      }
      for (const call of message.toolCalls ?? []) {
        items.push({
          type: "function_call",
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        });
      }
      return items;
    }
    case "tool":
      return [
        {
          type: "function_call_output",
          call_id: message.toolCallId,
          output: message.content,
        },
      ];
  }
}

function mapStopReason(response: OpenAI.Responses.Response): StopReason {
  if (response.status === "completed") {
    return "end_turn";
  }
  if (
    response.status === "incomplete" &&
    response.incomplete_details?.reason === "max_output_tokens"
  ) {
    return "max_tokens";
  }
  return "other";
}

/**
 * 基于 OpenAI SDK 的 LLMClient 实现，使用 Responses API（/responses）。
 * 默认指向 DeepSeek，也可通过 baseURL / model 换成任意兼容 Responses API 的服务。
 */
export class DeepSeekClient implements LLMClient {
  readonly model: string;
  private readonly client: OpenAI;

  constructor(options: DeepSeekClientOptions = {}) {
    this.model = options.model ?? process.env.DEEPSEEK_MODEL ?? DEFAULT_DEEPSEEK_MODEL;

    if (options.client) {
      this.client = options.client;
      return;
    }

    const apiKey = options.apiKey ?? process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      throw new Error(
        "Missing DeepSeek API key: set DEEPSEEK_API_KEY or pass apiKey to DeepSeekClient.",
      );
    }

    this.client = new OpenAI({
      apiKey,
      baseURL: options.baseURL ?? process.env.DEEPSEEK_BASE_URL ?? DEEPSEEK_BASE_URL,
    });
  }

  async chat(request: LLMRequest): Promise<LLMResponse> {
    const tools: Tool[] | undefined =
      request.tools && request.tools.length > 0
        ? request.tools.map((tool) => ({
            type: "function",
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
            strict: null,
          }))
        : undefined;

    let lastUserIndex = -1;
    for (let index = request.messages.length - 1; index >= 0; index--) {
      if (request.messages[index]?.role === "user") {
        lastUserIndex = index;
        break;
      }
    }
    let placeholderCount = 0;
    const input: ResponseInputItem[] = [];
    request.messages.forEach((message, index) => {
      input.push(
        ...toResponsesInput(message, {
          requireReasoning:
            Boolean(tools) && (lastUserIndex === -1 || index > lastUserIndex),
          nextPlaceholderId: () => `reasoning_placeholder_${++placeholderCount}`,
        }),
      );
    });

    const response = await this.client.responses.create({
      model: this.model,
      instructions: request.system,
      input,
      tools,
      max_output_tokens: request.maxTokens,
      temperature: request.temperature,
    });

    const toolCalls: ToolCall[] = [];
    const reasoningItems: LLMReasoningItem[] = [];
    for (const item of response.output) {
      if (item.type === "function_call") {
        toolCalls.push({
          id: item.call_id,
          name: item.name,
          arguments: item.arguments,
        });
      } else if (item.type === "reasoning") {
        reasoningItems.push({
          type: "reasoning",
          id: item.id,
          summary: item.summary,
          ...(item.content ? { content: item.content } : {}),
          ...(item.encrypted_content !== undefined
            ? { encrypted_content: item.encrypted_content }
            : {}),
          ...(item.status ? { status: item.status } : {}),
        });
      }
    }

    return {
      content: response.output_text ?? "",
      toolCalls,
      ...(reasoningItems.length > 0 ? { reasoningItems } : {}),
      stopReason: toolCalls.length > 0 ? "tool_use" : mapStopReason(response),
      usage: response.usage
        ? {
            inputTokens: response.usage.input_tokens,
            outputTokens: response.usage.output_tokens,
          }
        : undefined,
    };
  }
}
