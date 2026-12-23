import process from "node:process";
import { Agent, DeepSeekClient } from "./index.js";
import { getWeather } from "./tools/index.js";

// 可选加载 .env 文件
try {
  process.loadEnvFile();
} catch {
  // 没有 .env 文件时忽略
}

const question = process.argv.slice(2).join(" ").trim();
if (!question) {
  console.error('Usage: pnpm start "你的问题"');
  process.exit(1);
}

try {
  const client = new DeepSeekClient({});

  const agent = new Agent({
    client,
    system: "你是一个简洁的中文助手。需要时调用工具，再根据结果回答。",
    tools: [getWeather],
    onEvent(event) {
      if (event.type === "assistant") {
        if (event.content) console.log(`[assistant] ${event.content}`);
        for (const call of event.toolCalls) {
          console.log(`[tool_call] ${call.name}(${call.arguments})`);
        }
      } else {
        console.log(`[tool_result] ${event.name}: ${event.content}`);
      }
    },
  });

  const answer = await agent.run(question);
  console.log(`\n${answer}`);
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
