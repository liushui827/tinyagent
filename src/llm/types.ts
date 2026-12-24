export interface ToolCall {
  id: string;
  name: string;
  /** 原始 JSON 字符串参数，由具体工具用 zod 校验 */
  arguments: string;
}

export interface LLMReasoningItem {
  type: "reasoning";
  id: string;
  summary: { type: "summary_text"; text: string }[];
  content?: { type: "reasoning_text"; text: string }[];
  encrypted_content?: string | null;
  status?: "in_progress" | "completed" | "incomplete";
}

export interface SystemMessage {
  role: "system";
  content: string;
}

export interface UserMessage {
  role: "user";
  content: string;
}

export interface AssistantMessage {
  role: "assistant";
  content: string;
  toolCalls?: ToolCall[];
  reasoningItems?: LLMReasoningItem[];
}

export interface ToolResultMessage {
  role: "tool";
  toolCallId: string;
  name: string;
  content: string;
  isError?: boolean;
}

export type ChatMessage =
  | SystemMessage
  | UserMessage
  | AssistantMessage
  | ToolResultMessage;

/** 与具体模型厂商无关的工具描述（JSON Schema） */
export interface LLMToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LLMRequest {
  system?: string;
  messages: ChatMessage[];
  tools?: LLMToolSpec[];
  maxTokens?: number;
  temperature?: number;
}

export type StopReason = "end_turn" | "tool_use" | "max_tokens" | "other";

export interface LLMUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface LLMResponse {
  content: string;
  toolCalls: ToolCall[];
  reasoningItems?: LLMReasoningItem[];
  stopReason: StopReason;
  usage?: LLMUsage;
}

/** 所有模型后端的统一抽象，SDK 细节藏在实现里 */
export interface LLMClient {
  readonly model?: string;
  chat(request: LLMRequest): Promise<LLMResponse>;
}
