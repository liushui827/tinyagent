import type {
  ChatMessage,
  LLMClient,
  ToolCall,
} from "./llm/types.js";
import { toToolSpec, type Tool } from "./tools/index.js";

export type AgentEvent =
  | { type: "assistant"; content: string; toolCalls: ToolCall[] }
  | {
      type: "tool_result";
      toolCallId: string;
      name: string;
      content: string;
      isError: boolean;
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
  private readonly specs: ReturnType<typeof toToolSpec>[] | undefined;
  private readonly maxSteps: number;
  private readonly maxTokens?: number;
  private readonly temperature?: number;
  private readonly onEvent?: (event: AgentEvent) => void;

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
      const response = await this.client.chat({
        system: this.system,
        messages: this.messages,
        tools: this.specs,
        maxTokens: this.maxTokens,
        temperature: this.temperature,
      });
      console.log(`Agent step ${step}: model response: ${JSON.stringify(response)}`);

      this.messages.push({
        role: "assistant",
        content: response.content,
        ...(response.toolCalls.length > 0 ? { toolCalls: response.toolCalls } : {}),
      });
      this.onEvent?.({
        type: "assistant",
        content: response.content,
        toolCalls: response.toolCalls,
      });

      if (response.toolCalls.length === 0) {
        return response.content;
      }

      for (const call of response.toolCalls) {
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
          toolCallId: call.id,
          name: call.name,
          content: result.content,
          isError: result.isError,
        });
      }
    }

    throw new Error(`Agent exceeded max steps (${this.maxSteps}) without a final answer`);
  }
}
