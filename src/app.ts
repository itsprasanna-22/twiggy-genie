import express from "express";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z, ZodError } from "zod";
import * as auth from "./auth.ts";
import * as c from "./commerce.ts";
import { buildMcpServer } from "./mcp.ts";
import { newSession, runTurn, type Session } from "./agent.ts";
import { seed } from "./db.ts";
import type { LLM } from "./llm.ts";

export function createApp(opts: { llm?: LLM } = {}) {
  seed();
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use(express.static(fileURLToPath(new URL("../public", import.meta.url))));

  // simple per-IP limit on credential endpoints
  const hits = new Map<string, number[]>();
  const limit = (max: number): express.RequestHandler => (req, res, next) => {
    const k = `${req.ip}${req.path}`, now = Date.now();
    const h = (hits.get(k) ?? []).filter((t) => now - t < 60_000);
    hits.set(k, [...h, now]);
    h.length >= max ? res.status(429).json({ error: "Too many requests" }) : next();
  };

  const creds = z.object({ email: z.string().email(), password: z.string().min(8).max(200) });
  app.post("/api/signup", limit(20), (req, res) => {
    const { email, password } = creds.parse(req.body);
    try { res.json({ token: auth.issueToken(auth.createUser(email, password, req.body.profile)) }); }
    catch (e) { if (String(e).includes("UNIQUE")) { res.status(409).json({ error: "Email already registered" }); return; } throw e; }
  });
  app.post("/api/login", limit(20), (req, res) => {
    const { email, password } = creds.parse(req.body);
    const id = auth.login(email, password);
    id ? res.json({ token: auth.issueToken(id) }) : res.status(401).json({ error: "Wrong email or password" });
  });
  app.post("/api/eval/token", limit(300), (req, res) => { res.json({ token: auth.createEvalUser(req.body) }); });

  app.use("/mcp", async (req, res) => {
    const user = auth.userFromHeader(req.headers.authorization);
    if (!user) { res.status(401).set("WWW-Authenticate", "Bearer").json({ error: "Missing or invalid bearer token" }); return; }
    if (req.method !== "POST") { res.status(405).set("Allow", "POST").end(); return; }
    // stateless: a fresh server per request, bound to this user only
    const server = buildMcpServer(user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  const api = express.Router();
  api.use((req, res, next) => {
    const user = auth.userFromHeader(req.headers.authorization);
    if (!user) { res.status(401).json({ error: "Login required" }); return; }
    res.locals.user = user;
    next();
  });
  api.get("/profile", (_q, res) => { res.json(res.locals.user); });
  api.put("/profile", (req, res) => { auth.updateProfile(res.locals.user.id, req.body); res.json(auth.userById(res.locals.user.id)); });
  api.get("/restaurants", (req, res) => {
    const n = z.coerce.number().optional();
    const f = z.object({ query: z.string().optional(), cuisine: z.string().optional(), veg_only: z.enum(["true", "false"]).transform((v) => v === "true").optional(), max_price: n, min_rating: n, max_eta_minutes: n, limit: n }).parse(req.query);
    res.json(c.search(res.locals.user, f));
  });
  api.get("/restaurants/:id/menu", (req, res) => { res.json(c.menu(res.locals.user, req.params.id)); });
  api.get("/cart", (_q, res) => { res.json(c.cart(res.locals.user)); });
  api.put("/cart/items", (req, res) => {
    const b = z.object({ dish_id: z.string(), quantity: z.number(), replace_cart: z.boolean().optional() }).parse(req.body);
    res.json(c.setCartItem(res.locals.user, b.dish_id, b.quantity, b.replace_cart));
  });
  api.post("/orders/preview", (req, res) => { res.json(c.preview(res.locals.user, req.body?.max_total)); });
  api.post("/orders", (req, res) => { res.json(c.placeOrder(res.locals.user, String(req.body?.confirmation_id))); });
  api.get("/orders/:id", (req, res) => { res.json(c.track(res.locals.user, req.params.id)); });
  api.post("/orders/:id/cancel", (req, res) => { res.json(c.cancel(res.locals.user, req.params.id)); });

  const sse = (res: express.Response) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" });
    return (data: unknown) => { res.write(`data: ${JSON.stringify(data)}\n\n`); };
  };
  api.get("/events", (req, res) => {
    const send = sse(res);
    const channel = `user:${res.locals.user.id}`;
    c.orderEvents.on(channel, send);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => { clearInterval(ping); c.orderEvents.off(channel, send); });
  });

  const sessions = new Map<number, Session>();
  const busy = new Set<number>();
  api.post("/chat", async (req, res) => {
    const { message, reset } = z.object({ message: z.string().min(1).max(1000), reset: z.boolean().optional() }).parse(req.body);
    const user: auth.User = res.locals.user;
    if (busy.has(user.id)) { res.status(409).json({ error: "Still working on your last message" }); return; }
    busy.add(user.id);
    const send = sse(res);
    try {
      const session = (!reset && sessions.get(user.id)) || newSession();
      sessions.set(user.id, session);
      const port = req.socket.localPort;
      await runTurn({ mcpUrl: `http://127.0.0.1:${port}/mcp`, token: req.headers.authorization!.slice(7), user, session, message, llm: opts.llm, emit: send });
    } catch (e) {
      console.error(e);
      sessions.delete(user.id); // drop a possibly half-written history
      send({ type: "error", message: "Genie could not reply. Check the server logs and LLM settings." });
    } finally {
      busy.delete(user.id);
      send({ type: "done", cart: c.cart(user) });
      res.end();
    }
  });
  app.use("/api", api);

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof c.CommerceError) { res.status(err.code === "NOT_FOUND" ? 404 : 409).json({ error: err.code, message: err.message }); return; }
    if (err instanceof ZodError) { res.status(400).json({ error: "Invalid input", issues: err.issues }); return; }
    console.error(err);
    res.status(err.status ?? 500).json({ error: "Request failed" });
  });
  return app;
}
