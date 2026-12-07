# AGENTS.md

Guide for coding agents working on demo-shop.

## How to run
- Web: `cd web && npm run dev`
- API: `cd api && npm run dev`
- Tests: `npm test` inside each service

## Rules
- Follow `.claude/skills/api-conventions` for anything that touches the API.
- Prices are integers in cents. Never use floats for money.
- Don't change `payments-stub/`: it stands for another company's service.
