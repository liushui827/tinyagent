import { Agent, type AgentOptions } from "./basic.js";

const PLAN_AND_SOLVE_SYSTEM_PROMPT = [
  "Use the Plan-and-Solve approach to solve the user's request.",
  "First identify the goal and create a concise, ordered plan of actionable steps.",
  "Then execute the steps in order, using available tools when appropriate and adapting the plan to their results.",
  "When all necessary steps are complete, answer the user directly and concisely.",
  "Do not reveal private chain-of-thought; provide only the answer and, when useful, a brief summary of the approach.",
].join(" ");

export class PlanAndSolveAgent extends Agent {
  constructor(options: AgentOptions) {
    super({
      ...options,
      system: options.system
        ? `${PLAN_AND_SOLVE_SYSTEM_PROMPT}\n\n${options.system}`
        : PLAN_AND_SOLVE_SYSTEM_PROMPT,
    });
  }
}
