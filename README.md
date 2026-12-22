# tinyAgent

A tiny TypeScript agent framework built on the OpenAI SDK (defaults to DeepSeek's OpenAI-compatible API) with a provider-neutral `LLMClient` abstraction and zod-typed tools.

## Features

- `LLMClient` interface — swap providers without touching the agent loop
- `OpenAIClient` — OpenAI SDK implementation pointed at DeepSeek by default (`https://api.deepseek.com`, model `deepseek-flash`)
- `defineTool` — zod-schema tools with automatic JSON Schema generation and argument validation
- `Agent` — minimal loop: call model → execute tool calls → feed results back → repeat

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
  agent.ts          # Agent loop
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
