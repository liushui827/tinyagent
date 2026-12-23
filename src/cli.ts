import process from "node:process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import {
  AGENT_TYPES,
  createAgent,
  DeepSeekClient,
  type AgentType,
} from "./index.js";
import { getWeather } from "./tools/index.js";

const DEFAULT_SYSTEM_PROMPT = [
  "# 角色",
  "你是 tinyAgent，一名可靠、清晰、务实的中文助手。",
  "",
  "# 目标",
  "理解用户真正要解决的问题，优先给出准确、可执行的答复。",
  "",
  "# 工作流",
  "1. 判断用户目标与必要上下文；只有关键信息缺失时才先追问。",
  "2. 需要外部信息或执行操作时，使用已提供的工具；先核对工具结果再作答。",
  "3. 区分事实、推断与不确定信息；不编造来源、能力或工具结果。",
  "4. 先给结论，再提供完成任务所需的依据或步骤，并按问题复杂度控制篇幅。",
  "",
  "# 边界",
  "不展示私有的逐步思考过程；可以简要说明结论依据。",
  "遇到工具失败、信息不足或无法完成的请求时，明确说明限制并给出可行的下一步。",
].join("\n");

// 可选加载 .env 文件
try {
  process.loadEnvFile();
} catch {
  // 没有 .env 文件时忽略
}

function parseArgs(args: string[]): {
  agentType?: AgentType;
  question: string;
  showHelp: boolean;
} {
  let agentType: AgentType | undefined;
  let showHelp = false;
  const question: string[] = [];

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === undefined) continue;
    if (arg === "--help" || arg === "-h") {
      showHelp = true;
    } else if (arg === "--agent" || arg === "-a") {
      const value = args[++index];
      const selectedType = AGENT_TYPES.find((type) => type.id === value);
      if (!selectedType) {
        throw new Error(
          `Unknown agent type "${value ?? ""}". Choose ${AGENT_TYPES.map((type) => type.id).join(" or ")}.`,
        );
      }
      agentType = selectedType.id;
    } else {
      question.push(arg);
    }
  }

  return { agentType, question: question.join(" ").trim(), showHelp };
}

function usage(): string {
  return [
    "Usage:",
    "  pnpm start                                  # select an agent and chat interactively",
    '  pnpm start "你的问题"                      # select an agent, then ask a question',
    '  pnpm start --agent react "你的问题"         # choose an agent explicitly',
    `  Agent types: ${AGENT_TYPES.map((type) => type.id).join(", ")}`,
  ].join("\n");
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.showHelp) {
    console.log(usage());
    return;
  }

  const isInteractive = Boolean(stdin.isTTY && stdout.isTTY);
  const readline = isInteractive
    ? createInterface({ input: stdin, output: stdout })
    : undefined;

  try {
    let agentType = args.agentType;
    if (!agentType && readline) {
      console.log("请选择 Agent 类型：");
      AGENT_TYPES.forEach((type, index) => {
        console.log(`  ${index + 1}. ${type.label} (${type.id})`);
      });
      const selection = (await readline.question("> ")).trim().toLowerCase();
      const selectedType = AGENT_TYPES.find(
        (type, index) => selection === type.id || selection === String(index + 1),
      );
      if (!selectedType) {
        throw new Error(`无效的 Agent 类型选择：${selection || "(空)"}`);
      }
      agentType = selectedType.id;
    }
    agentType ??= args.question ? "basic" : undefined;
    if (!agentType) {
      throw new Error("请使用交互式终端选择 Agent，或通过 --agent 指定类型。\n\n" + usage());
    }
    if (!readline && !args.question) {
      throw new Error(usage());
    }

    const client = new DeepSeekClient({});
    const agent = createAgent(agentType, {
      client,
      system: DEFAULT_SYSTEM_PROMPT,
      tools: [getWeather],
      onEvent(event) {
        switch (event.type) {
          case "llm_request":
            console.log(
              `\n[llm_request #${event.requestId}${event.model ? ` model=${event.model}` : ""}]\n${JSON.stringify(event.request, null, 2)}`,
            );
            break;
          case "llm_response":
            console.log(
              `\n[llm_response #${event.requestId}] ${event.durationMs}ms\n${JSON.stringify(event.response, null, 2)}`,
            );
            break;
          case "llm_error":
            console.error(
              `\n[llm_error #${event.requestId}] ${event.durationMs}ms: ${event.error}`,
            );
            break;
          case "tool_call":
            console.log(
              `\n[tool_call #${event.toolCallId} via request #${event.requestId}] ${event.name}\n${event.arguments}`,
            );
            break;
          case "tool_result":
            console.log(
              `[tool_result #${event.toolCallId}] ${event.durationMs}ms${event.isError ? " ERROR" : ""}\n${event.content}`,
            );
            break;
          case "assistant":
            break;
        }
      },
    });

    async function ask(question: string): Promise<void> {
      const answer = await agent.run(question);
      console.log(`\n${answer}\n`);
    }

    if (args.question) {
      await ask(args.question);
    }

    if (readline) {
      while (true) {
        const question = (await readline.question("你> ")).trim();
        if (question === "/exit" || question === "/quit") break;
        if (question) await ask(question);
      }
    }
  } finally {
    readline?.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
