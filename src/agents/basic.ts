import type {
  ChatMessage,
  LLMClient,
  LLMRequest,
  LLMResponse,
  ToolCall,
} from "../llm/types.js";
import { toToolSpec, type Tool } from "../tools/index.js";

export type AgentEvent =
  | {
      type: "llm_request";
      requestId: number;
      model?: string;
      request: LLMRequest;
    }
  | {
      type: "llm_response";
      requestId: number;
      response: LLMResponse;
      durationMs: number;
    }
  | {
      type: "llm_error";
      requestId: number;
      error: string;
      durationMs: number;
    }
  | { type: "assistant"; content: string; toolCalls: ToolCall[] }
  | {
      type: "tool_call";
      requestId: number;
      toolCallId: string;
      name: string;
      arguments: string;
    }
  | {
      type: "tool_result";
      requestId: number;
      toolCallId: string;
      name: string;
      arguments: string;
      content: string;
      isError: boolean;
      durationMs: number;
    };

export interface AgentOptions {
  client: LLMClient;
  system?: string;
  tools?: Tool[];
  /** 单次 run 内最多调用模型的轮数，默认 10 */
  maxSteps?: number;
  maxTokens?: number;
  temperature?: number;
  onEvent?: (event: AgentEvent) => void;
}

interface ToolExecutionResult {
  content: string;
  isError: boolean;
}

async function executeTool(tool: Tool, call: ToolCall): Promise<ToolExecutionResult> {
  let rawArgs: unknown;
  try {
    rawArgs = call.arguments.trim() === "" ? {} : JSON.parse(call.arguments);
  } catch (error) {
    return {
      content: `Error: invalid JSON arguments for tool "${call.name}": ${errorMessage(error)}`,
      isError: true,
    };
  }

  const parsed = tool.schema.safeParse(rawArgs);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return {
      content: `Error: invalid arguments for tool "${call.name}": ${issues}`,
      isError: true,
    };
  }

  try {
    const output = await tool.execute(parsed.data);
    return {
      content: typeof output === "string" ? output : JSON.stringify(output),
      isError: false,
    };
  } catch (error) {
    return {
      content: `Error: tool "${tool.name}" failed: ${errorMessage(error)}`,
      isError: true,
    };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 一个极简的 agent loop：
 * 调用模型 → 若有工具调用则执行并回填结果 → 重复，直到模型给出最终文本。
 */
export class Agent {
  readonly messages: ChatMessage[] = [];
  private readonly client: LLMClient;
  private readonly system?: string;
  private readonly tools: Map<string, Tool>;
  protected readonly specs: ReturnType<typeof toToolSpec>[] | undefined;
  protected readonly maxSteps: number;
  private readonly maxTokens?: number;
  private readonly temperature?: number;
  private readonly onEvent?: (event: AgentEvent) => void;
  private requestCount = 0;

  constructor(options: AgentOptions) {
    this.client = options.client;
    this.system = options.system;
    this.tools = new Map((options.tools ?? []).map((tool) => [tool.name, tool]));
    this.specs =
      options.tools && options.tools.length > 0
        ? options.tools.map(toToolSpec)
        : undefined;
    this.maxSteps = options.maxSteps ?? 10;
    this.maxTokens = options.maxTokens;
    this.temperature = options.temperature;
    this.onEvent = options.onEvent;
  }

  async run(userMessage: string): Promise<string> {
    this.messages.push({ role: "user", content: userMessage });

    for (let step = 0; step < this.maxSteps; step++) {
      const { requestId, response } = await this.requestModel();
      this.recordAssistantResponse(response);

      if (response.toolCalls.length === 0) {
        return response.content;
      }

      await this.executeToolCalls(response.toolCalls, requestId);
    }

    throw new Error(`Agent exceeded max steps (${this.maxSteps}) without a final answer`);
  }

  protected async requestModel(
    overrides: Pick<Partial<LLMRequest>, "system" | "messages" | "tools"> = {},
  ): Promise<{
    requestId: number;
    response: LLMResponse;
  }> {
    const requestId = ++this.requestCount;
    const messages = overrides.messages ?? this.messages;
    const request: LLMRequest = {
      system: "system" in overrides ? overrides.system : this.system,
      messages: messages.map((message) => ({
        ...message,
        ...(message.role === "assistant" && message.toolCalls
          ? { toolCalls: [...message.toolCalls] }
          : {}),
        ...(message.role === "assistant" && message.reasoningItems
          ? { reasoningItems: structuredClone(message.reasoningItems) }
          : {}),
      })),
      tools: "tools" in overrides ? overrides.tools : this.specs,
      maxTokens: this.maxTokens,
      temperature: this.temperature,
    };
    const startedAt = Date.now();
    this.onEvent?.({
      type: "llm_request",
      requestId,
      model: this.client.model,
      request: structuredClone(request),
    });

    let response: LLMResponse;
    try {
      response = await this.client.chat(request);
    } catch (error) {
      this.onEvent?.({
        type: "llm_error",
        requestId,
        error: errorMessage(error),
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }

    this.onEvent?.({
      type: "llm_response",
      requestId,
      response: structuredClone(response),
      durationMs: Date.now() - startedAt,
    });
    return { requestId, response };
  }

  protected recordAssistantResponse(response: LLMResponse): void {
    this.messages.push({
      role: "assistant",
      content: response.content,
      ...(response.toolCalls.length > 0 ? { toolCalls: response.toolCalls } : {}),
      ...(response.reasoningItems
        ? { reasoningItems: structuredClone(response.reasoningItems) }
        : {}),
    });
    this.onEvent?.({
      type: "assistant",
      content: response.content,
      toolCalls: response.toolCalls,
    });
  }

  protected async executeToolCalls(
    toolCalls: ToolCall[],
    requestId: number,
  ): Promise<void> {
    for (const call of toolCalls) {
      this.onEvent?.({
        type: "tool_call",
        requestId,
        toolCallId: call.id,
        name: call.name,
        arguments: call.arguments,
      });
      const startedAt = Date.now();
      const tool = this.tools.get(call.name);
      const result: ToolExecutionResult = tool
        ? await executeTool(tool, call)
        : { content: `Error: unknown tool "${call.name}"`, isError: true };

      this.messages.push({
        role: "tool",
        toolCallId: call.id,
        name: call.name,
        content: result.content,
        ...(result.isError ? { isError: true } : {}),
      });
      this.onEvent?.({
        type: "tool_result",
        requestId,
        toolCallId: call.id,
        name: call.name,
        arguments: call.arguments,
        content: result.content,
        isError: result.isError,
        durationMs: Date.now() - startedAt,
      });
    }
  }
}
