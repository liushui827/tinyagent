import { Agent, type AgentOptions } from "./basic.js";
import { PlanAndSolveAgent } from "./plan-and-solve.js";
import { ReactAgent } from "./react.js";

export { Agent, type AgentEvent, type AgentOptions } from "./basic.js";
export { PlanAndSolveAgent } from "./plan-and-solve.js";
export { ReactAgent } from "./react.js";

export const AGENT_TYPES = [
  { id: "basic", label: "基础 Agent" },
  { id: "react", label: "ReAct Agent" },
  { id: "plan-and-solve", label: "Plan-and-Solve Agent" },
] as const;

export type AgentType = (typeof AGENT_TYPES)[number]["id"];

export function createAgent(type: AgentType, options: AgentOptions): Agent {
  switch (type) {
    case "basic":
      return new Agent(options);
    case "react":
      return new ReactAgent(options);
    case "plan-and-solve":
      return new PlanAndSolveAgent(options);
  }
}
