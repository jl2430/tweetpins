# Repository Guidelines

## Project Structure & Module Organization
The main extractor lives in `src/` (Playwright automation, parsers, storage, and utilities). The REST API is in `api/src`, the React UI is in `web/src`, and shared TypeScript types are in `shared/src` (built to `shared/dist`). Runtime outputs go to `data/` (scraped data, progress) and `logs/` (runtime logs); compiled JS goes to `dist/`.

## Build, Test, and Development Commands
Install dependencies in the package you are working in (e.g., `npm install` at repo root, `api/`, or `web/`).

- `npm run dev` (root): run the extractor with `ts-node`.
- `npm start` or `npm run extract` (root): build then run the compiled extractor.
- `npm run build` (root): compile TypeScript to `dist/`.
- `npm run dev:api` / `npm run dev:web`: start the API or UI dev server.
- `npm run dev:all`: run API and UI together.
- `cd web && npm run lint`: lint the UI with ESLint.

## Coding Style & Naming Conventions
This repo is TypeScript-first with strict `tsconfig` settings. Follow existing formatting: 2-space indentation, semicolons, and single quotes. File naming follows existing patterns (camelCase for utilities like `bookmarkScraper.ts`, PascalCase for React components like `BookmarkCard.tsx`, and `useX` for hooks).

## Testing Guidelines
There is no automated test suite configured yet. If you add tests, use a clear naming convention like `*.test.ts` / `*.test.tsx` and document the new test command in the relevant `package.json`.

## Commit & Pull Request Guidelines
Commit history uses Conventional Commit-style prefixes (e.g., `refactor: ...`); keep using that pattern. PRs should include a brief summary, testing steps (commands you ran), and UI screenshots for `web/` changes. Avoid committing generated data or logs (`data/`, `logs/`, `dist/`).

## Configuration & Runtime Notes
The extractor expects a Chrome instance with remote debugging enabled (`--remote-debugging-port=9222`). Key scraping limits, output paths, and GraphQL settings live in `src/config/config.ts`. Keep credentials out of the repo and use local configuration where needed.
