import { createHash, randomBytes, scryptSync, timingSafeEqual, randomUUID } from "node:crypto";
import { z } from "zod";
import { get, run } from "./db.ts";
import type { Diet } from "./guardrails.ts";

export interface User { id: number; email: string; diet: Diet; allergens: string[]; city: string; address: string; lat: number | null; lng: number | null; budget: number }

export const profileSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  city: z.string().min(1).max(60),
  address: z.string().max(200).default(""),
  lat: z.number().nullable().default(null),
  lng: z.number().nullable().default(null),
  budget: z.number().positive().max(100000).default(500),
});

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function createUser(email: string, password: string, profile: unknown): number {
  const p = profileSchema.parse(profile);
  const salt = randomBytes(16);
  const hash = `${salt.toString("hex")}:${scryptSync(password, salt, 32).toString("hex")}`;
  return Number(run("INSERT INTO users(email,pass,diet,allergens,city,address,lat,lng,budget) VALUES(?,?,?,?,?,?,?,?,?)",
    email.toLowerCase(), hash, p.diet, JSON.stringify(p.allergens), p.city, p.address, p.lat, p.lng, p.budget).lastInsertRowid);
}

export function login(email: string, password: string): number | null {
  const u = get("SELECT id,pass FROM users WHERE email=?", email.toLowerCase());
  if (!u) return null;
  const [salt, hash] = u.pass.split(":");
  return timingSafeEqual(Buffer.from(hash, "hex"), scryptSync(password, Buffer.from(salt, "hex"), 32)) ? u.id : null;
}

export function issueToken(userId: number): string {
  const token = randomBytes(32).toString("base64url");
  run("INSERT INTO tokens VALUES(?,?,?)", sha(token), userId, Date.now() + 7 * 864e5);
  return token;
}

export function userById(id: number): User {
  const u = get("SELECT * FROM users WHERE id=?", id);
  return { ...u, allergens: JSON.parse(u.allergens), pass: undefined };
}

export function userFromHeader(header?: string): User | null {
  const token = header?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return null;
  const row = get("SELECT user_id FROM tokens WHERE hash=? AND expires>?", sha(token), Date.now());
  return row ? userById(row.user_id) : null;
}

export function updateProfile(userId: number, profile: unknown) {
  const p = profileSchema.parse(profile);
  run("UPDATE users SET diet=?,allergens=?,city=?,address=?,lat=?,lng=?,budget=? WHERE id=?",
    p.diet, JSON.stringify(p.allergens), p.city, p.address, p.lat, p.lng, p.budget, userId);
}

export function createEvalUser(profile: unknown) {
  const id = createUser(`eval-${randomUUID()}@eval.local`, randomBytes(24).toString("hex"), profile);
  return issueToken(id);
}
