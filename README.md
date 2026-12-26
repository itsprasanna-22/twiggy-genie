# Twiggy Genie

Order food from any AI assistant over MCP. One Node service holds the commerce API, the MCP server (`/mcp`) and the Genie web app.

## Run

Needs Node 22.13+.

    npm ci
    cp .env.example .env      # add LLM_API_KEY (Groq, Gemini or OpenRouter)
    npm start                 # http://localhost:3000

## Dataset

The provided v1 dataset is in `data/` and is loaded on first start (delete `twiggy.db` to reseed). Field names are mapped in `src/dataset.ts`; `data/sample/` is a tiny set used by the tests. Users without coordinates are placed at their city's centre.

## Get a test token

    curl -X POST http://localhost:3000/api/eval/token \
      -H 'Content-Type: application/json' \
      -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'

Returns `{"token":"..."}`, valid for 7 days. Use it as `Authorization: Bearer <token>`.

## Connect an MCP client

MCP Inspector: `npx @modelcontextprotocol/inspector`, transport **Streamable HTTP**, URL `http://localhost:3000/mcp`, add the Authorization header.

Cursor (`~/.cursor/mcp.json`):

    {"mcpServers":{"twiggy":{"url":"http://localhost:3000/mcp","headers":{"Authorization":"Bearer <token>"}}}}

Claude Desktop (through the `mcp-remote` bridge; use your HTTPS URL when deployed):

    {"mcpServers":{"twiggy":{"command":"npx","args":["-y","mcp-remote","http://localhost:3000/mcp","--header","Authorization:${AUTH}"],"env":{"AUTH":"Bearer <token>"}}}}

## Tools

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
`add_to_cart.quantity` is the new total for that dish; `0` removes it.

## REST API

| Method | Path |
|---|---|
| POST | `/api/signup`, `/api/login`, `/api/eval/token` |
| GET, PUT | `/api/profile` |
| GET | `/api/restaurants`, `/api/restaurants/:id/menu` |
| GET, PUT | `/api/cart`, `/api/cart/items` |
| POST | `/api/orders/preview`, `/api/orders`, `/api/orders/:id/cancel` |
| GET | `/api/orders/:id`, `/api/events` (SSE order updates) |
| POST | `/api/chat` (SSE) |

## Test and evaluate

    npm test
    npm run typecheck
    npm run eval              # writes evals/RESULTS.md

The runner uses the 40 intents in `data/intents.json`. When Genie shows a preview, the simulated user replies `yes` once. On free LLM tiers rate limits make a full run slow.

## Eval results

Live app: https://twiggy-genie-
rrf9.onrender.com

openai/gpt-oss-20b, first 26 of the 40 intents: 22 passed, 0 constraint violations. Failed: 4, 5, 15, 16, 20. Full table in evals/RESULTS.md.


Some intents ask for things the v1 data does not have in that city (for example no biryani of the requested kind in Pune, and no tree-nut-free dessert in Mumbai). Refusing is right there, but the runner still counts intents 5, 29 and such dessert cases as failures, so read them by hand.

## Deploy

Any Docker host (Render, Railway, Fly.io). Set `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`. SQLite is on local disk, so data resets on redeploy unless you mount a volume and point `DB_PATH` at it.

## Extras

Streaming replies with tool trace, live order updates, past-order memory, Hinglish confirmations, browser voice input and output (Chrome).
