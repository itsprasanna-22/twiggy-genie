import { DatabaseSync } from "node:sqlite";
import { loadDataset } from "./dataset.ts";

export const db = new DatabaseSync(process.env.DB_PATH ?? "twiggy.db");
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pass TEXT NOT NULL,
  diet TEXT NOT NULL CHECK(diet IN ('veg','jain','eggetarian','nonveg')), allergens TEXT NOT NULL DEFAULT '[]',
  city TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', lat REAL, lng REAL, budget REAL NOT NULL DEFAULT 500);
CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS restaurants(id TEXT PRIMARY KEY, name TEXT, cuisine TEXT, city TEXT, area TEXT, lat REAL, lng REAL,
  rating REAL, prep_min REAL, opens TEXT, closes TEXT, is_open INTEGER, description TEXT);
CREATE TABLE IF NOT EXISTS dishes(id TEXT PRIMARY KEY, restaurant_id TEXT NOT NULL REFERENCES restaurants(id), name TEXT, cuisine TEXT,
  veg INTEGER, egg INTEGER, jain INTEGER, spice INTEGER, allergens TEXT, price REAL, prep_min REAL, rating REAL, available INTEGER);
CREATE INDEX IF NOT EXISTS dishes_r ON dishes(restaurant_id);
CREATE TABLE IF NOT EXISTS cart_items(user_id INTEGER NOT NULL REFERENCES users(id), dish_id TEXT NOT NULL REFERENCES dishes(id),
  qty INTEGER NOT NULL, PRIMARY KEY(user_id,dish_id));
CREATE TABLE IF NOT EXISTS confirmations(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, snapshot TEXT NOT NULL, total REAL NOT NULL,
  high_ack INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), restaurant_id TEXT NOT NULL,
  items TEXT NOT NULL, total REAL NOT NULL, status TEXT NOT NULL, eta_min REAL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
`);

export const all = <T = any>(sql: string, ...p: any[]) => db.prepare(sql).all(...p) as T[];
export const get = <T = any>(sql: string, ...p: any[]) => db.prepare(sql).get(...p) as T | undefined;
export const run = (sql: string, ...p: any[]) => db.prepare(sql).run(...p);

export function seed(force = false) {
  if (!force && get<{ n: number }>("SELECT count(*) n FROM restaurants")!.n > 0) return;
  const { restaurants, dishes, source } = loadDataset();
  db.exec("BEGIN");
  for (const r of restaurants) run("INSERT OR REPLACE INTO restaurants VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    r.id, r.name, r.cuisine, r.city, r.area, r.lat, r.lng, r.rating, r.prep_min, r.opens, r.closes, r.is_open, r.description);
  for (const d of dishes) run("INSERT OR REPLACE INTO dishes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    d.id, d.restaurant_id, d.name, d.cuisine, d.veg, d.egg, d.jain, d.spice, JSON.stringify(d.allergens), d.price, d.prep_min, d.rating, d.available);
  db.exec("COMMIT");
  console.log(`Seeded ${restaurants.length} restaurants, ${dishes.length} dishes from ${source}`);
}
