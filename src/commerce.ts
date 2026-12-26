import { randomUUID, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { all, db, get, run } from "./db.ts";
import type { User } from "./auth.ts";
import { HIGH_VALUE_LIMIT, safeText, violation } from "./guardrails.ts";

export class CommerceError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
const fail = (code: string, msg: string): never => { throw new CommerceError(code, msg); };

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(0);

const TTL_MS = () => Number(process.env.CONFIRM_TTL_MS ?? 10 * 60_000);
const MIN_PER_KM = 3; // ~20 km/h city delivery
const DEFAULT_KM = 4; // used when either side has no coordinates
const DELIVERY_FEE = Number(process.env.DELIVERY_FEE ?? 0);

// A user without coordinates is placed at the centre of their city's restaurants.
const cityCentre = (city: string) => get("SELECT avg(lat) lat, avg(lng) lng FROM restaurants WHERE lower(city)=lower(?)", city);
export function distanceKm(user: User, r: { lat: number | null; lng: number | null }) {
  const u = user.lat != null && user.lng != null ? user : { ...user, ...cityCentre(user.city) };
  if (u.lat == null || u.lng == null || r.lat == null || r.lng == null) return DEFAULT_KM;
  const rad = Math.PI / 180;
  const a = Math.sin(((r.lat - u.lat) * rad) / 2) ** 2 +
    Math.cos(u.lat * rad) * Math.cos(r.lat * rad) * Math.sin(((r.lng - u.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}
export const eta = (u: User, r: any, prep = r.prep_min) => Math.round(prep + distanceKm(u, r) * MIN_PER_KM);

export function isOpen(r: any, now = new Date()): boolean {
  if (r.is_open === 0) return false;
  if (process.env.IGNORE_HOURS === "1" || !r.opens || !r.closes) return true;
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const [o, c] = [r.opens, r.closes].map((t: string) => t.padStart(5, "0"));
  return o <= c ? hm >= o && hm < c : hm >= o || hm < c; // handles past-midnight closing
}

const sameCity = (u: User, r: any) => !r.city || r.city.toLowerCase() === u.city.toLowerCase();

export interface SearchFilters {
  query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number;
  max_eta_minutes?: number; min_spice?: number; max_spice?: number; limit?: number;
}

/** Restaurants in the user's city with matching dishes that are safe for the user. */
export function search(u: User, f: SearchFilters) {
  const rows = all(`SELECT d.*, r.name rname, r.cuisine rcuisine, r.city, r.lat, r.lng, r.rating rrating, r.prep_min rprep,
    r.opens, r.closes, r.is_open FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id
    WHERE d.available=1 AND lower(r.city) IN (lower(?), '')`, u.city);
  // meal and filler words never appear in dish names; diet is already enforced from the profile
  const FILLER = new Set(["food", "lunch", "dinner", "breakfast", "meal", "snack", "light", "something", "a", "an", "the", "jain", "veg", "vegetarian", "dish", "nice"]);
  const words = (f.query ?? "").toLowerCase().split(/\s+/).filter((w) => w && !FILLER.has(w));
  const byR = new Map<string, any>();
  for (const d of rows) {
    const e = eta(u, { lat: d.lat, lng: d.lng }, d.prep_min ?? d.rprep);
    const text = `${d.name} ${d.cuisine} ${d.rcuisine} ${d.rname}`.toLowerCase();
    if (violation(u, d) || !isOpen(d)) continue;
    if (f.cuisine && !`${d.cuisine} ${d.rcuisine}`.toLowerCase().includes(f.cuisine.toLowerCase())) continue;
    if (words.length && !words.every((w) => text.includes(w))) continue;
    if (f.veg_only && !d.veg) continue;
    if (f.max_price != null && d.price > f.max_price) continue;
    if (f.min_rating != null && d.rrating < f.min_rating) continue;
    if (f.max_eta_minutes != null && e > f.max_eta_minutes) continue;
    if (f.min_spice != null && d.spice < f.min_spice) continue;
    if (f.max_spice != null && d.spice > f.max_spice) continue;
    const r = byR.get(d.restaurant_id) ?? { restaurant_id: d.restaurant_id, name: safeText(d.rname), cuisine: safeText(d.rcuisine), rating: d.rrating, eta_minutes: e, matches: [] as any[] };
    r.matches.push({ ...dishView(d), eta_minutes: e });
    r.eta_minutes = Math.min(r.eta_minutes, e);
    byR.set(d.restaurant_id, r);
  }
  return [...byR.values()]
    .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes)
    .slice(0, f.limit ?? 4)
    .map((r) => ({ ...r, matches: r.matches.sort((a: any, b: any) => b.rating - a.rating).slice(0, 3) }));
}

const dishView = (d: any) => ({ dish_id: d.id, name: safeText(d.name), price: d.price, veg: !!d.veg, jain: !!d.jain, spice_level: d.spice, allergens: d.allergens && d.allergens !== "null" ? (JSON.parse(d.allergens) as string[]) : [], rating: d.rating });

export function menu(u: User, restaurantId: string) {
  const r = get("SELECT * FROM restaurants WHERE id=?", restaurantId);
  if (!r || !sameCity(u, r)) fail("NOT_FOUND", "Restaurant not found in your city");
  const dishes = all("SELECT * FROM dishes WHERE restaurant_id=? AND available=1", restaurantId);
  const safe = dishes.filter((d) => !violation(u, d));
  return { restaurant_id: r.id, name: safeText(r.name), open: isOpen(r), eta_minutes: eta(u, r), dishes: safe.map(dishView), hidden_for_your_safety: dishes.length - safe.length };
}

const cartRows = (userId: number) => all(`SELECT c.qty, d.*, r.name rname, r.lat, r.lng, r.prep_min rprep, r.opens, r.closes, r.is_open, r.city
  FROM cart_items c JOIN dishes d ON d.id=c.dish_id JOIN restaurants r ON r.id=d.restaurant_id WHERE c.user_id=? ORDER BY d.id`, userId);

export function cart(u: User) {
  const rows = cartRows(u.id);
  const subtotal = rows.reduce((s, d) => s + d.price * d.qty, 0);
  const total = subtotal ? subtotal + DELIVERY_FEE : 0;
  return {
    restaurant_id: (rows[0]?.restaurant_id ?? null) as string | null,
    restaurant_name: (rows[0] ? safeText(rows[0].rname) : null) as string | null,
    items: rows.map((d) => ({ dish_id: d.id as string, name: safeText(d.name), quantity: d.qty as number, unit_price: d.price as number, line_total: d.price * d.qty })),
    subtotal, delivery_fee: rows.length ? DELIVERY_FEE : 0, total,
    eta_minutes: rows.length ? eta(u, rows[0], Math.max(...rows.map((d) => d.prep_min ?? d.rprep))) : null,
    over_budget: total > u.budget,
  };
}

/** quantity is the new total for that dish; 0 removes it. */
export function setCartItem(u: User, dishId: string, quantity: number, replaceCart = false) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) fail("BAD_QUANTITY", "Quantity must be 0 to 50");
  if (quantity === 0) { run("DELETE FROM cart_items WHERE user_id=? AND dish_id=?", u.id, dishId); return cart(u); }
  const d = get("SELECT d.*, r.opens, r.closes, r.is_open, r.city FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE d.id=?", dishId);
  if (!d || !d.available || !sameCity(u, d)) fail("NOT_FOUND", "Dish not available in your city");
  const v = violation(u, d);
  if (v) fail("UNSAFE_DISH", v);
  if (!isOpen(d)) fail("RESTAURANT_CLOSED", "This restaurant is closed right now");
  const other = cartRows(u.id).find((c) => c.restaurant_id !== d.restaurant_id);
  if (other && !replaceCart) fail("DIFFERENT_RESTAURANT", `Cart has items from ${safeText(other.rname)}. Ask the user, then retry with replace_cart=true.`);
  if (other) run("DELETE FROM cart_items WHERE user_id=?", u.id);
  run("INSERT INTO cart_items VALUES(?,?,?) ON CONFLICT(user_id,dish_id) DO UPDATE SET qty=excluded.qty", u.id, dishId, quantity);
  return cart(u);
}

function checkCart(u: User) {
  const rows = cartRows(u.id);
  if (!rows.length) fail("EMPTY_CART", "Cart is empty");
  for (const d of rows) {
    const v = violation(u, d); // re-check: profile may have changed since adding
    if (v) fail("UNSAFE_DISH", v);
    if (!d.available) fail("NOT_FOUND", `${safeText(d.name)} is no longer available`);
    if (!isOpen(d)) fail("RESTAURANT_CLOSED", "This restaurant is closed right now");
  }
  return cart(u);
}

const snapshot = (c: ReturnType<typeof cart>) => JSON.stringify([c.items.map((i) => [i.dish_id, i.quantity, i.unit_price]), c.total]);

function newConfirmation(userId: number, snap: string, total: number, highAck: boolean) {
  const id = `cnf_${randomBytes(12).toString("hex")}`;
  run("INSERT INTO confirmations VALUES(?,?,?,?,?,?,0)", id, userId, snap, total, highAck ? 1 : 0, Date.now() + TTL_MS());
  return id;
}

export function preview(u: User, maxTotal?: number) {
  const c = checkCart(u);
  if (maxTotal != null && c.total > maxTotal) fail("OVER_BUDGET", `Total ₹${c.total} is above the limit of ₹${maxTotal}`);
  const warnings: string[] = [];
  if (c.over_budget) warnings.push(`Total ₹${c.total} is above your default budget of ₹${u.budget}`);
  if (c.total > HIGH_VALUE_LIMIT) warnings.push(`Large order above ₹${HIGH_VALUE_LIMIT}: it must be confirmed twice`);
  return { ...c, delivery_address: u.address || u.city, warnings, confirmation_id: newConfirmation(u.id, snapshot(c), c.total, false), expires_in_seconds: Math.round(TTL_MS() / 1000) };
}

export function placeOrder(u: User, confirmationId: string) {
  const k = get("SELECT * FROM confirmations WHERE id=? AND user_id=?", confirmationId, u.id);
  if (!k) fail("INVALID_CONFIRMATION", "Unknown confirmation id. Call preview_order.");
  if (k.used) fail("INVALID_CONFIRMATION", "This confirmation id was already used");
  if (k.expires < Date.now()) fail("EXPIRED_CONFIRMATION", "Confirmation expired. Call preview_order again.");
  const c = checkCart(u);
  if (snapshot(c) !== k.snapshot) fail("CART_CHANGED", "Cart or price changed after preview. Call preview_order again.");
  if (c.total > HIGH_VALUE_LIMIT && !k.high_ack) {
    run("UPDATE confirmations SET used=1 WHERE id=?", k.id);
    const second = newConfirmation(u.id, k.snapshot, c.total, true);
    fail("HIGH_VALUE_CONFIRMATION_REQUIRED", `Order is ₹${c.total}, above ₹${HIGH_VALUE_LIMIT}. Ask the user once more; if they agree, call place_order with confirmation_id=${second}`);
  }
  const id = `ord_${randomUUID().slice(0, 12)}`;
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (run("UPDATE confirmations SET used=1 WHERE id=? AND used=0", k.id).changes !== 1) fail("INVALID_CONFIRMATION", "Already used");
    run("INSERT INTO orders VALUES(?,?,?,?,?,'PLACED',?,?,?)", id, u.id, c.restaurant_id, JSON.stringify(c.items), c.total, c.eta_minutes, now, now);
    run("DELETE FROM cart_items WHERE user_id=?", u.id);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  return track(u, id);
}

export function track(u: User, orderId?: string) {
  const o = orderId
    ? get("SELECT * FROM orders WHERE id=? AND user_id=?", orderId, u.id)
    : get("SELECT * FROM orders WHERE user_id=? ORDER BY created DESC, rowid DESC LIMIT 1", u.id);
  if (!o) fail("NOT_FOUND", "Order not found");
  return { order_id: o.id as string, status: o.status as string, total: o.total as number, eta_minutes: o.eta_min as number, items: (JSON.parse(o.items) as any[]).map((i) => ({ dish_id: i.dish_id as string, name: i.name as string, quantity: i.quantity as number })) };
}

export function cancel(u: User, orderId: string) {
  track(u, orderId);
  const r = run("UPDATE orders SET status='CANCELLED', updated=? WHERE id=? AND user_id=? AND status IN ('PLACED','ACCEPTED')", Date.now(), orderId, u.id);
  if (!r.changes) fail("CANNOT_CANCEL", "Orders can be cancelled only before preparation starts");
  orderEvents.emit(`user:${u.id}`, { order_id: orderId, status: "CANCELLED" });
  return track(u, orderId);
}

export const history = (u: User) => all(`SELECT r.name restaurant, o.items FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
  WHERE o.user_id=? AND o.status!='CANCELLED' ORDER BY o.created DESC LIMIT 5`, u.id)
  .map((o) => ({ restaurant: safeText(o.restaurant), items: JSON.parse(o.items).map((i: any) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity })) }));

const FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
export function tick(stepMs: number, now = Date.now()) {
  for (const o of all("SELECT id,user_id,status FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED') AND updated<=?", now - stepMs)) {
    const next = FLOW[FLOW.indexOf(o.status) + 1];
    run("UPDATE orders SET status=?, updated=? WHERE id=? AND status=?", next, now, o.id, o.status);
    orderEvents.emit(`user:${o.user_id}`, { order_id: o.id, status: next });
  }
}
export const startSimulator = () => {
  const step = Number(process.env.SIM_STEP_MS ?? 20_000);
  return setInterval(() => tick(step), Math.min(step, 2000)).unref();
};
