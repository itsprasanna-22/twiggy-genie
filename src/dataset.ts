// The only file that knows the dataset's field names. Each field accepts several aliases.
import { existsSync, readFileSync } from "node:fs";

const pick = (o: any, ...keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null && v !== "");
const num = (v: any, d: number | null = null) => (v === undefined || Number.isNaN(Number(v)) ? d : Number(v));
const bool = (v: any) => v === true || v === 1 || /^(true|yes|1|y)$/i.test(String(v ?? ""));
const list = (v: any): string[] | null =>
  v === undefined ? null : Array.isArray(v) ? v.map(String) : String(v).split(/[,;|]/).map((s) => s.trim()).filter((s) => s && !/^none$/i.test(s));
const SPICE: Record<string, number> = { none: 0, mild: 1, low: 1, medium: 2, spicy: 3, hot: 3, high: 3, "extra hot": 4, "very spicy": 4 };

export function normalizeRestaurant(r: any) {
  const loc = typeof r.location === "object" && r.location ? r.location : {};
  const open = pick(r, "is_open", "open", "isOpen");
  const [from, to] = String(r.open_hours ?? "").split("-"); // "10:00-23:00"
  return {
    id: String(pick(r, "id", "restaurant_id", "restaurantId")),
    name: String(pick(r, "name", "restaurant_name") ?? ""),
    cuisine: [pick(r, "cuisine", "cuisines") ?? ""].flat().join(", "),
    city: String(pick(r, "city") ?? loc.city ?? ""),
    area: String(pick(r, "area", "locality") ?? loc.area ?? (typeof r.location === "string" ? r.location : "")),
    lat: num(pick(r, "lat", "latitude") ?? loc.lat ?? loc.latitude),
    lng: num(pick(r, "lng", "lon", "longitude") ?? loc.lng ?? loc.lon ?? loc.longitude),
    rating: num(pick(r, "rating"), 0),
    prep_min: num(pick(r, "prep_minutes", "prep_time_min", "prep_time"), 20),
    opens: pick(r, "opens_at", "open_time", "opening_time") ?? (to ? from.trim() : null),
    closes: pick(r, "closes_at", "close_time", "closing_time") ?? (to ? to.trim() : null),
    is_open: open === undefined ? null : bool(open) ? 1 : 0,
    description: String(pick(r, "description") ?? ""),
  };
}

export function normalizeDish(d: any) {
  const type = String(pick(d, "diet", "veg_type", "food_type", "type") ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const vegRaw = pick(d, "veg", "is_veg", "isVeg", "veg_or_nonveg");
  const veg = vegRaw !== undefined ? bool(vegRaw) || /^veg(etarian)?$/i.test(String(vegRaw)) : ["veg", "vegetarian", "jain"].includes(type);
  const allergens = list(pick(d, "allergens", "allergen"));
  const name = String(pick(d, "name", "dish_name") ?? "");
  const spice = pick(d, "spice_level", "spice", "spiceLevel");
  return {
    id: String(pick(d, "id", "dish_id", "dishId")),
    restaurant_id: String(pick(d, "restaurant_id", "restaurantId")),
    name,
    cuisine: String(pick(d, "cuisine") ?? ""),
    veg: veg ? 1 : 0,
    egg: bool(pick(d, "contains_egg", "egg")) || type.startsWith("egg") || /\begg|omelet/i.test(name) || allergens?.some((a) => /egg/i.test(a)) ? 1 : 0,
    jain: bool(pick(d, "jain", "jain_friendly", "is_jain", "isJain")) || type === "jain" ? 1 : 0,
    spice: num(spice, SPICE[String(spice).toLowerCase()] ?? 0),
    // unknown allergen data stays unknown (null) so the guard can fail closed
    allergens,
    price: num(pick(d, "price", "price_inr"), 0),
    prep_min: num(pick(d, "prep_minutes", "prep_time_min", "prep_time", "prep_time_mins", "prepTime")),
    rating: num(pick(d, "rating"), 0),
    available: pick(d, "available", "is_available") === undefined || bool(pick(d, "available", "is_available")) ? 1 : 0,
  };
}

export function loadDataset() {
  const dir = process.env.DATA_DIR ?? "data";
  const real = existsSync(`${dir}/restaurants.json`);
  const base = real ? dir : "data/sample";
  const read = (f: string, key: string) => {
    const j = JSON.parse(readFileSync(`${base}/${f}`, "utf8"));
    return Array.isArray(j) ? j : j[key];
  };
  return {
    source: base,
    restaurants: read("restaurants.json", "restaurants").map(normalizeRestaurant),
    dishes: read("dishes.json", "dishes").map(normalizeDish),
  };
}
