# Architecture

    Browser ──/api/chat (SSE)──> Genie agent ──MCP over HTTP──┐
    Claude / Cursor / Inspector ──/mcp (bearer)───────────────┤
                                                              v
                             MCP tools ──> commerce.ts + guardrails.ts ──> SQLite
                                                  ^ order simulator

One process, so deployment is one container. Genie calls `/mcp` over HTTP with the user's token, so it has no private path around the rules.

## Why the confirmation id lives in code
A prompt can be ignored or injected; a database check cannot. `preview_order` stores the user id, a snapshot of the cart and total, and an expiry. `place_order` verifies all of them, re-checks diet, allergens and opening hours, and consumes the id inside a transaction.

Above ₹2,000 the first id is rejected and a second one is issued.

**Limit:** the server cannot know whether a human said yes to a third-party assistant. It only guarantees a preview happened. Genie goes further: it allows `place_order` only for an id shown in an earlier turn, when the current message is a plain yes.

## Ask or act
The prompt tells the model to act when there is a dish, cuisine or craving, and to ask one question when there is no food hint or an edit could mean several items. This part is model judgement. Safety does not depend on it.

## Guardrails
- Diet and allergens: checked on search, menu, add, preview and place. Allergen synonyms and dish names are checked. Missing allergen data blocks the dish for users with allergies.
- Injection: restaurant descriptions are never returned to any model. Names are screened and truncated.
- Stated budget ("under ₹300"): Genie extracts it and forces it into `search_restaurants` and `preview_order`.

## Trade-offs
- SQLite instead of Postgres: no setup, but single instance only.
- Chat history is in memory and lost on restart.
- ETA = prep time + straight-line distance × 3 min/km (4 km if coordinates are missing).
- The allergen guard is only as good as the data plus the synonym list.
- `/api/eval/token` is open because the test contract requires it; it only creates isolated users and is rate limited.

## Eval failure and fix
To be filled from a real `npm run eval` run: the failing intent, the cause, the change.
