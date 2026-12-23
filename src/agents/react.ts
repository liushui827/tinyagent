import { Agent, type AgentOptions } from "./basic.js";

const REACT_SYSTEM_PROMPT = [
  "Use the ReAct pattern to solve the user's request.",
  "Reason about what information or action is needed, use an available tool when appropriate,",
  "and use the tool result as an observation before deciding what to do next.",
  "When you have enough information, answer the user directly and concisely.",
  "Do not reveal private chain-of-thought; provide only a brief conclusion or useful summary.",
].join(" ");

export class ReactAgent extends Agent {
  constructor(options: AgentOptions) {
    super({
      ...options,
      system: options.system
        ? `${REACT_SYSTEM_PROMPT}\n\n${options.system}`
        : REACT_SYSTEM_PROMPT,
    });
  }
}
