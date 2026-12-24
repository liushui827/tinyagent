# tinyAgent

A tiny TypeScript agent framework built on the OpenAI SDK (defaults to DeepSeek's OpenAI-compatible API) with a provider-neutral `LLMClient` abstraction and zod-typed tools.

## Features

- `LLMClient` interface — swap providers without touching the agent loop
- `OpenAIClient` — OpenAI SDK implementation pointed at DeepSeek by default (`https://api.deepseek.com`, model `deepseek-flash`)
- `defineTool` — zod-schema tools with automatic JSON Schema generation and argument validation
- `Agent` — minimal loop: call model → execute tool calls → feed results back → repeat
- `ReactAgent` — explicit Thought → Action → Observation cycles; both phases receive tool definitions, and tool calls from either phase are executed as actions
- ReAct Thought and Action phases each count as one model request toward `maxSteps`
- `PlanAndSolveAgent` — generates an explicit plan in a separate model call, then executes it with available tools
- `ReflectionAgent` — drafts, reviews, and refines its answer
- CLI trace logs — full model requests/responses and tool inputs/results with timings

## Requirements

- Node.js >= 20
- pnpm

## Setup

```bash
pnpm install
cp .env.example .env    # fill in DEEPSEEK_API_KEY
```

## Usage

```bash
pnpm start "杭州今天天气怎么样？"
```

Without arguments, the CLI lets you choose an agent and opens an interactive
conversation. Enter `/exit` or `/quit` to end it. You can also choose an agent
explicitly:

```bash
pnpm start --agent basic "杭州今天天气怎么样？"
pnpm start --agent react "杭州今天天气怎么样？"
pnpm start --agent plan-and-solve "杭州今天天气怎么样？"
pnpm start --agent reflection "杭州今天天气怎么样？"
```

```ts
import { z } from "zod";
import { Agent, OpenAIClient, defineTool } from "tinyagent";

const getWeather = defineTool({
  name: "get_weather",
  description: "获取指定城市的当前天气",
  schema: z.object({ city: z.string() }),
  execute: ({ city }) => JSON.stringify({ city, condition: "晴" }),
});

const agent = new Agent({
  client: new OpenAIClient({}),          // reads DEEPSEEK_API_KEY
  system: "You are a helpful assistant.",
  tools: [getWeather],
});

console.log(await agent.run("杭州天气怎么样？"));
```

## Project layout

```
src/
  index.ts          # public exports
  cli.ts            # example CLI entry
  agent.ts          # backward-compatible Agent export
  agents/
    index.ts        # agent registry and factory
    basic.ts        # basic tool-calling agent
    re-act.ts       # ReAct agent
    plan-and-solve.ts # Plan-and-Solve agent
    reflection.ts    # Reflection agent
  tools/
    index.ts        # re-exports helpers and all tools
    core.ts         # defineTool / toToolSpec
    weather.ts      # example weather tool
  llm/
    types.ts        # LLMClient, messages, tool specs
    openai.ts       # OpenAIClient (OpenAI SDK)
tests/              # vitest tests
```

## Scripts

| Script            | Description                              |
| ----------------- | ---------------------------------------- |
| `pnpm dev`        | Run the CLI in watch mode                |
| `pnpm start`      | Run the CLI once                         |
| `pnpm build`      | Compile to `dist/` with declarations     |
| `pnpm typecheck`  | Type-check without emitting              |
| `pnpm test`       | Run the test suite                       |
| `pnpm test:watch` | Run tests in watch mode                  |
