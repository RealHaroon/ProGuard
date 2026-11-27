# Repository Guidelines

## Project Structure & Module Organization

The React and TypeScript client lives in `src/`: `components/` holds views, `engine/` holds trading and risk calculations, `services/` holds integrations, and `hooks/` holds reusable React behavior. `src/main.tsx` mounts the app. The Express entry point is `server.ts`, with server-side adapters and storage helpers in `server/`. Static icons and AI Studio assets are in `public/`. Firestore rules are in `firestore.rules`; `security_spec.md` documents their security expectations.

## Build, Test, and Development Commands

- `npm install` installs dependencies (the repository also includes `bun.lock`).
- `npm run dev` starts the local Express/Vite development server through `tsx server.ts`.
- `npm run build` produces the client bundle in `dist/`.
- `npm run preview` serves the built client for local inspection.
- `npm run lint` runs TypeScript checking with `tsc --noEmit`.

Run `npm run lint` and `npm run build` before opening a pull request. Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY` when working on AI features.

## Coding Style & Naming Conventions

Follow the existing TypeScript style: two-space indentation, single-quoted imports and strings, semicolons, and named exports for engine helpers. Use `PascalCase` for React components and types, `camelCase` for functions and variables, and descriptive component filenames such as `RiskConsoleView.tsx`. Keep pure risk logic in `src/engine/` and UI behavior in components or hooks. The ESLint configuration targets Firebase security rules; `npm run lint` is the repository's TypeScript check, not an ESLint command.

## Testing Guidelines

There is no automated test runner or coverage threshold configured in `package.json`. `firestore.rules.test.ts` currently lists security cases but does not execute them. For changes to risk calculations or Firestore rules, add executable tests with a configured runner and document how to run them in the pull request. Until then, verify affected flows manually and report the steps and results.

## Commit & Pull Request Guidelines

No Git history is available in this checkout, so there is no established commit-message convention to follow. Use short, imperative subjects such as `Fix daily drawdown calculation`. Pull requests should describe the behavior changed, link a relevant issue when one exists, list validation commands and manual checks, and include screenshots for visible UI changes. Never commit real API keys or local `.env` files.
