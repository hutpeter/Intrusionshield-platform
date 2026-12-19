/** Pure CRM foundation; authorization and persistence belong to the service boundary. */
export type Contact = Readonly<{ tenantId: string; id: string; sourceProfileId: string; displayName: string; email: string }>;
export type ApprovedProfile = Readonly<{ tenantId: string; profileId: string; displayName: string; email: string; approved: boolean }>;
export function reconcileProfile(tenantId: string, existing: Contact | undefined, profile: ApprovedProfile, newId: string): Contact {
  if (!tenantId || profile.tenantId !== tenantId || !profile.approved) throw new Error("Invalid approved profile scope");
  if (!profile.profileId.trim() || !profile.displayName.trim() || !profile.email.trim()) throw new Error("Incomplete profile");
  if (existing && (existing.tenantId !== tenantId || existing.sourceProfileId !== profile.profileId)) throw new Error("Contact scope mismatch");
  if (!existing && !newId.trim()) throw new Error("Contact ID required");
  return { tenantId, id: existing?.id ?? newId, sourceProfileId: profile.profileId, displayName: profile.displayName.trim(), email: profile.email.trim() };
}
export type Opportunity = Readonly<{ tenantId: string; currency: string; amountMinor: number; probabilityBasisPoints: number }>;
/** Weighted forecast by currency, rounded per opportunity; never sums unlike currencies. */
export function weightedForecast(tenantId: string, opportunities: readonly Opportunity[]): Record<string, number> {
  const totals: Record<string, number> = Object.create(null);
  for (const o of opportunities) {
    if (!tenantId || o.tenantId !== tenantId) throw new Error("Opportunity scope mismatch");
    if (!/^[A-Z]{3}$/.test(o.currency) || !Number.isSafeInteger(o.amountMinor) || o.amountMinor < 0 || !Number.isInteger(o.probabilityBasisPoints) || o.probabilityBasisPoints < 0 || o.probabilityBasisPoints > 10000) throw new Error("Invalid opportunity");
    const weighted = Number((BigInt(o.amountMinor) * BigInt(o.probabilityBasisPoints) + 5000n) / 10000n);
    const total = (totals[o.currency] ?? 0) + weighted;
    if (!Number.isSafeInteger(total)) throw new Error("Forecast overflow");
    totals[o.currency] = total;
  }
  return totals;
}
