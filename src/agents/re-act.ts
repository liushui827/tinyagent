import { Agent, type AgentOptions } from "./basic.js";

const REACT_SYSTEM_PROMPT = [
  "你是一个 ReAct Agent。通过明确交替的思考、行动和观察阶段来解决用户请求。",
  "不要泄露私有思维链；思考阶段只输出简短、适合用户阅读的下一步摘要。",
].join(" ");

const THOUGHT_PROMPT = [
  "现在进入 ReAct 循环的思考阶段。",
  "回顾用户请求和此前所有观察，判断下一步需要什么信息或采取什么行动。",
  "需要工具时可以直接调用工具；如果暂时不需要工具，用一句简洁的话说明下一步判断。",
  "不要给出最终答案，也不要泄露私有思维链。",
].join(" ");

const ACTION_PROMPT = [
  "现在进入 ReAct 循环的行动阶段。根据上一条 assistant 消息中的下一步判断采取行动。",
  "需要使用工具时，将工具调用作为行动；不要假设行动成功，等待工具结果作为下一条观察。",
  "如果不需要工具，或现有观察已足够，请直接、简洁地回答用户。",
  "如果工具返回错误，根据错误观察调整做法，不要盲目重复相同的行动。",
  "不要泄露私有思维链。",
].join(" ");

export class ReactAgent extends Agent {
  private readonly userSystem?: string;

  constructor(options: AgentOptions) {
    super(options);
    this.userSystem = options.system;
  }

  override async run(userMessage: string): Promise<string> {
    this.messages.push({ role: "user", content: userMessage });
    let steps = 0;

    while (steps < this.maxSteps) {
      const { requestId: thoughtRequestId, response: thought } =
        await this.requestModel({
          system: this.withUserSystem(THOUGHT_PROMPT),
          tools: this.specs,
        });
      steps++;

      this.recordAssistantResponse(thought);

      if (thought.toolCalls.length > 0) {
        await this.executeToolCalls(thought.toolCalls, thoughtRequestId);
        continue;
      }
      if (!thought.content.trim()) {
        throw new Error("ReAct thought phase returned an empty next-step summary");
      }

      if (steps >= this.maxSteps) {
        break;
      }

      const { requestId, response: action } = await this.requestModel({
        system: this.withUserSystem(ACTION_PROMPT),
      });
      steps++;
      this.recordAssistantResponse(action);

      if (action.toolCalls.length === 0) {
        return action.content;
      }

      await this.executeToolCalls(action.toolCalls, requestId);
    }

    throw new Error(`Agent exceeded max steps (${this.maxSteps}) without a final answer`);
  }

  private withUserSystem(instructions: string): string {
    return this.userSystem
      ? `${REACT_SYSTEM_PROMPT}\n${instructions}\n\n${this.userSystem}`
      : `${REACT_SYSTEM_PROMPT}\n${instructions}`;
  }
}
