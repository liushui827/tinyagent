import { Agent, type AgentOptions } from "./basic.js";

const PLANNER_SYSTEM_PROMPT = [
  "你负责计划与求解流程中的规划阶段。",
  "针对用户最新请求，制定简洁、有序且可执行的解决步骤。",
  "指出所需信息、关键决策和可能需要使用的工具，但不要执行计划或直接回答请求。",
  "只输出计划，不要展示私有的逐步思考过程。",
].join(" ");

const SOLVER_SYSTEM_PROMPT = [
  "你负责计划与求解流程中的执行阶段。",
  "上一条 assistant 消息包含针对用户最新请求制定的计划。",
  "按顺序执行计划中的步骤，必要时使用可用工具，并根据工具结果调整后续步骤。",
  "不要只复述计划；任务完成后，直接向用户提供简洁的最终答复。",
  "不要展示私有的逐步思考过程。",
].join(" ");

export class PlanAndSolveAgent extends Agent {
  private readonly userSystem?: string;

  constructor(options: AgentOptions) {
    super(options);
    this.userSystem = options.system;
  }

  override async run(userMessage: string): Promise<string> {
    if (this.maxSteps < 1) {
      throw new Error(
        `Agent exceeded max steps (${this.maxSteps}) without a final answer`,
      );
    }

    this.messages.push({ role: "user", content: userMessage });

    let steps = 1;
    const { response: plan } = await this.requestModel({
      system: this.withUserSystem(PLANNER_SYSTEM_PROMPT),
      tools: undefined,
    });

    if (plan.toolCalls.length > 0) {
      throw new Error("Plan-and-Solve planner returned tool calls instead of a text plan");
    }
    if (!plan.content.trim()) {
      throw new Error("Plan-and-Solve planner returned an empty plan");
    }
    this.recordAssistantResponse(plan);

    while (steps < this.maxSteps) {
      steps++;
      const { requestId, response } = await this.requestModel({
        system: this.withUserSystem(SOLVER_SYSTEM_PROMPT),
      });
      this.recordAssistantResponse(response);

      if (response.toolCalls.length === 0) {
        return response.content;
      }

      await this.executeToolCalls(response.toolCalls, requestId);
    }

    throw new Error(
      `Agent exceeded max steps (${this.maxSteps}) without a final answer`,
    );
  }

  private withUserSystem(instructions: string): string {
    return this.userSystem
      ? `${instructions}\n\n${this.userSystem}`
      : instructions;
  }
}
