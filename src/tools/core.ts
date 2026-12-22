import { z } from "zod";
import type { LLMToolSpec } from "../llm/types.js";

export interface Tool<TInput = unknown> {
  name: string;
  description: string;
  schema: z.ZodType<TInput>;
  execute(input: TInput): Promise<string> | string;
}

/**
 * 定义一个工具，从 zod schema 自动推导 execute 的入参类型。
 */
export function defineTool<TSchema extends z.ZodType>(tool: {
  name: string;
  description: string;
  schema: TSchema;
  execute(input: z.output<TSchema>): Promise<string> | string;
}): Tool<z.output<TSchema>> {
  return tool as unknown as Tool<z.output<TSchema>>;
}

/** 把工具的 zod schema 转成给模型看的 JSON Schema */
export function toToolSpec(tool: Tool): LLMToolSpec {
  const schema = z.toJSONSchema(tool.schema) as Record<string, unknown>;
  delete schema.$schema;

  return {
    name: tool.name,
    description: tool.description,
    parameters: schema,
  };
}
