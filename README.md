# tinyAgent

A tiny TypeScript agent framework.

## Requirements

- Node.js >= 20
- pnpm

## Development

```bash
pnpm install
pnpm dev         # run src/index.ts in watch mode
pnpm typecheck   # type-check without emitting
pnpm test        # run tests once
pnpm build       # emit JS + d.ts to dist/
```

## Scripts

| Script           | Description                          |
| ---------------- | ------------------------------------ |
| `pnpm dev`       | Run `src/index.ts` with watch        |
| `pnpm start`     | Run `src/index.ts` once              |
| `pnpm build`     | Compile to `dist/` with declarations |
| `pnpm typecheck` | Type-check only                      |
| `pnpm test`      | Run the test suite                   |
| `pnpm test:watch`| Run tests in watch mode              |
