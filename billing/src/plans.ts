import type { PlanId } from "./types.js";

/** A monetizable plan priced in BRL. */
export interface Plan {
  id: PlanId;
  name: string;
  /** Price in cents (the unit AbacatePay's API expects). R$ 29,00 => 2900. */
  priceCents: number;
  /** Requests allowed per paid monthly window. */
  monthlyQuota: number;
  /** Length of the paid window in days. PIX is a one-time charge per cycle. */
  windowDays: number;
  /** Charge description (AbacatePay caps this at 37 chars on v1). */
  description: string;
}

export const PLANS: Record<PlanId, Plan> = {
  starter: {
    id: "starter",
    name: "Starter",
    priceCents: 2900, // R$ 29,00
    monthlyQuota: 10_000,
    windowDays: 30,
    description: "API BR Starter - 10k req/mes",
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceCents: 9900, // R$ 99,00
    monthlyQuota: 100_000,
    windowDays: 30,
    description: "API BR Pro - 100k req/mes",
  },
  business: {
    id: "business",
    name: "Business",
    priceCents: 29900, // R$ 299,00
    monthlyQuota: 1_000_000,
    windowDays: 30,
    description: "API BR Business - 1M req/mes",
  },
};

export function getPlan(id: PlanId): Plan {
  const plan = PLANS[id];
  if (!plan) throw new Error(`Unknown plan: ${String(id)}`);
  return plan;
}

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && value in PLANS;
}

/** Format an integer cents amount as Brazilian currency, e.g. 2900 => "R$ 29,00". */
export function formatBRL(cents: number): string {
  const reais = Math.trunc(cents / 100);
  const centavos = Math.abs(cents % 100)
    .toString()
    .padStart(2, "0");
  const grouped = reais
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `R$ ${grouped},${centavos}`;
}
