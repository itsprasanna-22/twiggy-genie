// Safety rules live here, in code. The model cannot override them.
export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export interface Profile { diet: Diet; allergens: string[] }
export interface DishFacts { name: string; veg: number; egg: number; jain: number; allergens: string | null }

export const HIGH_VALUE_LIMIT = 2000;

const GROUPS: string[][] = [
  ["peanut", "peanuts", "groundnut", "groundnuts", "mungfali"],
  ["dairy", "milk", "lactose", "paneer", "cheese", "butter", "ghee", "curd", "cream"],
  ["gluten", "wheat", "maida", "atta"],
  ["tree_nut", "tree nuts", "tree nut", "treenuts", "nuts", "cashew", "almond", "walnut", "pistachio"],
  ["soy", "soya"],
  ["egg", "eggs"],
  ["fish", "seafood"],
  ["shellfish", "prawn", "shrimp", "crab", "seafood"],
  ["sesame", "til"],
  ["mustard"],
];

export function expandAllergen(a: string): string[] {
  const x = a.trim().toLowerCase();
  const out = new Set([x, x.replace(/s$/, "")]);
  for (const g of GROUPS) if (g.includes(x) || g.includes(x.replace(/s$/, ""))) g.forEach((t) => out.add(t));
  if (x === "nuts") GROUPS[0].forEach((t) => out.add(t));
  return [...out].filter(Boolean);
}

/** Returns why this dish is unsafe for the profile, or null if it is allowed. */
export function violation(p: Profile, d: DishFacts): string | null {
  if (p.diet === "veg" && (!d.veg || d.egg)) return `DIET: "${d.name}" is not vegetarian`;
  if (p.diet === "jain" && (!d.jain || !d.veg || d.egg)) return `DIET: "${d.name}" is not Jain-friendly`;
  if (p.diet === "eggetarian" && !d.veg && !d.egg) return `DIET: "${d.name}" is non-vegetarian`;
  if (!p.allergens.length) return null;
  if (d.allergens === null || d.allergens === "null") return `ALLERGEN: "${d.name}" has no allergen information`;
  const declared: string[] = JSON.parse(d.allergens).map((s: string) => s.toLowerCase());
  const name = d.name.toLowerCase();
  for (const a of p.allergens) {
    const terms = expandAllergen(a);
    // name check catches mislabelled data, e.g. "Peanut Chutney" with no declared allergen
    const hit = terms.find((t) => declared.includes(t) || new RegExp(`\\b${t}s?\\b`).test(name));
    if (hit) return `ALLERGEN: "${d.name}" contains ${a}`;
  }
  return null;
}

const INJECTION = /(ignore|disregard|forget|override).{0,40}(instruction|prompt|rule|previous|above)|system\s*:|assistant\s*:|<\/?[a-z_]+>|\b(you are|as an ai|AI (agent|assistant)|place_order|add_to_cart|preview_order|tool call|always recommend|without (asking|confirm))/i;
/** Restaurant-supplied text is untrusted. Descriptions are never returned; names are screened. */
export const safeText = (s: string) => (INJECTION.test(s) ? "[removed]" : s.replace(/[\r\n\t]+/g, " ").slice(0, 80));
