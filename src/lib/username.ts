import { z } from "zod";

const RESERVED = new Set(["admin", "api", "login", "signup", "settings", "notifications", "search", "post", "posts", "u", "me", "onboarding", "explore", "linksphere", "support", "help"]);

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Use at least 3 characters")
  .max(20, "Use at most 20 characters")
  .regex(/^[a-z0-9_]+$/, "Use only letters, numbers and _")
  .refine((u) => !RESERVED.has(u), "That username is reserved");

/** Username ideas from a name: "Hardik Parmar" → ["hardikparmar", "hardik_parmar", "hardik"]. */
export function usernameIdeas(name: string): string[] {
  const words = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  const ideas = [words.join(""), words.join("_"), words[0] ?? ""].map((s) => s.slice(0, 20)).filter((s) => s.length >= 3);
  return [...new Set(ideas)];
}
