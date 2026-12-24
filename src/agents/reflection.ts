import { Agent, type AgentOptions } from "./basic.js";

const REFLECTION_SYSTEM_PROMPT = [
  "采用“起草—审查—修订”的流程解决用户的请求。",
  "首先起草答案，然后检查其准确性、完整性、相关性和清晰度。",
  "需要时使用可用工具并结合工具结果；根据发现的问题修订答案。",
  "审查完成后，只提供润色后的最终答案。",
  "不要展示私有的逐步思考过程或内部审查记录。",
].join(" ");

export class ReflectionAgent extends Agent {
  constructor(options: AgentOptions) {
    super({
      ...options,
      system: options.system
        ? `${REFLECTION_SYSTEM_PROMPT}\n\n${options.system}`
        : REFLECTION_SYSTEM_PROMPT,
    });
  }

  override async run(userMessage: string): Promise<string> {
    this.messages.push({ role: "user", content: userMessage });

    let steps = 0;
    const stages = [
      "根据用户的原始请求起草答案。需要时使用可用工具。只返回草案，不要现在审查。",
      "审查上面的草案，检查准确性、完整性、相关性和清晰度。明确指出需要修改的问题；如果草案没有问题，就说明草案可靠。暂不编写最终答案。",
      "根据上面的审查意见修订草案。只返回润色后的最终答案。",
    ];

    for (const [index, instruction] of stages.entries()) {
      this.messages.push({ role: "user", content: instruction });
      let stageAnswer: string | undefined;

      while (steps < this.maxSteps) {
        steps++;
        const { requestId, response } = await this.requestModel();
        this.recordAssistantResponse(response);

        if (response.toolCalls.length === 0) {
          stageAnswer = response.content;
          break;
        }

        await this.executeToolCalls(response.toolCalls, requestId);
      }

      if (stageAnswer === undefined) {
        throw new Error(
          `Agent exceeded max steps (${this.maxSteps}) without a final answer`,
        );
      }

      if (index === stages.length - 1) {
        return stageAnswer;
      }
    }

    throw new Error(`Agent exceeded max steps (${this.maxSteps}) without a final answer`);
  }
}
