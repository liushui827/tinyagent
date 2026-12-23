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
      system: "你是一个简洁的中文助手。需要时调用工具，再根据结果回答。",
      tools: [getWeather],
      onEvent(event) {
        if (event.type === "assistant") {
          for (const call of event.toolCalls) {
            console.log(`[tool_call] ${call.name}(${call.arguments})`);
          }
        } else {
          console.log(`[tool_result] ${event.name}: ${event.content}`);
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
