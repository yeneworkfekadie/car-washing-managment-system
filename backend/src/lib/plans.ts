/** Subscription plan catalog (server-side source of truth). */
export interface Plan {
  id: string;
  name: string;
  monthlyPriceCents: number;
  monthlyWashQuota: number;
}

export const SUBSCRIPTION_PLANS: Plan[] = [
  { id: 'monthly-basic', name: 'Monthly Basic', monthlyPriceCents: 2900, monthlyWashQuota: 4 },
  { id: 'monthly-premium', name: 'Monthly Premium', monthlyPriceCents: 4900, monthlyWashQuota: 8 },
];

export function getPlan(planId: string): Plan | null {
  return SUBSCRIPTION_PLANS.find((p) => p.id === planId) ?? null;
}
