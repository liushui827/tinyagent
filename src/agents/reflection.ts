import { Agent, type AgentOptions } from "./basic.js";

const REFLECTION_SYSTEM_PROMPT = [
  "Use a draft-review-revise approach to solve the user's request.",
  "First prepare a draft answer, then check it for correctness, completeness, relevance, and clarity.",
  "Use available tools when needed and incorporate their results; revise the answer to address any issues found.",
  "When the review is complete, provide only the polished final answer.",
  "Do not reveal private chain-of-thought or internal review notes.",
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
      "Prepare a draft answer to the user's original request. Use available tools if needed. Return only the draft; do not review it yet.",
      "Review the draft answer above for correctness, completeness, relevance, and clarity. State concrete issues to fix, or say that it is sound. Do not write the final answer yet.",
      "Revise the draft using the review above. Return only the polished final answer.",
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
