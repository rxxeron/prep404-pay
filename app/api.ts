// Prep404 v2 billing API, shaped for this page. The page keeps its own Plan / Transaction types; this file maps the
// v2 responses onto them so the UI didn't have to change.
const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'https://api.prep404.app').replace(/\/+$/, '');

export interface Plan {
  slug: string; tier: string; name: string; tagline: string; priceBdt: number; originalPriceBdt?: number | null;
  billingPeriod: string; durationDays: number; badgeText?: string | null; features: string[];
  batchCode?: string | null; registrationOpensAt?: string | null; registrationClosesAt?: string | null;
  registrationStatus?: 'always_open' | 'upcoming' | 'open' | 'closed'; benefitNotes?: string | null;
}
export interface PublicCohort {
  code: string; name: string; description: string | null; batchCode: string | null; batchName: string | null;
  planCode: string | null; planName: string | null; effectiveFeatures: string[];
  registrationOpensAt: string; registrationClosesAt: string; startsAt: string; endsAt: string;
  maxSeats: number | null; seatsRemaining: number | null;
  registrationStatus: 'always_open' | 'upcoming' | 'open' | 'closed';
  allowFreeSelfEnroll: boolean; autoGrantOnPlan: boolean;
}
export interface ManualAccounts { bkashNumber: string; bkashAccountType: string; nagadNumber: string; nagadAccountType: string; instructions: string }
export interface Transaction { id: string; invoiceNumber: string; planSlug: string; planName: string; amountBdt: number; paymentMethod: string;
  payerAccount?: string; providerTrxId?: string; status: string; createdAt: string }
export interface Subscription { planSlug: string; tier: string; planName: string; status: string; expiresAt?: string | null }

type V2Plan = {
  code: string; name: string; description?: string | null; batch_code?: string | null;
  price_paisa: number | string; period_days: number; features: string[];
  registration_opens_at?: string | null; registration_closes_at?: string | null;
  registration_status?: 'always_open' | 'upcoming' | 'open' | 'closed'; benefit_notes?: string | null;
};
type V2Payment = { id: string; plan_code: string; provider: string; amount_paisa: number | string; status: string; created_at: string };

const ACCOUNT_TYPE: Record<string, string> = { personal: 'Send Money (Personal)', merchant: 'Payment (Merchant)', agent: 'Cash Out (Agent)' };
const FEATURE: Record<string, string> = {
  ai_tutor: 'Unlimited AI tutor',
  ai_bhaiya: 'Ask Bhaiya AI Tutor',
  unlimited_mocks: 'Unlimited full mock exams',
  daily_live_mock: 'Daily live mock exams',
  mistake_vault: 'Mistake Vault review',
  omr_packs: 'Printable OMR packs',
  live_exams: 'Live ranked exams',
  mentor_access: 'Mentor inbox support',
  mentor_priority: 'Priority human mentor',
  priority_mentor: 'Priority human mentor',
  exam_analytics: 'Detailed exam analytics',
};
const humanizeFeature = (f: string) =>
  FEATURE[f] ??
  f
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
const humanizeBadge = (code?: string | null) => {
  if (!code) return null;
  return code
    .toLowerCase()
    .replace(/_(\d{2})$/, " '$1")
    .replace(/_/g, ' ')
    .replace(/\b[a-z]/g, (c) => c.toUpperCase())
    .replace(/^(Hsc|Ssc)\b/, (c) => c.toUpperCase());
};
const bdt = (paisa: number | string) => Math.round(Number(paisa) / 100);
export const invoiceOf = (paymentId: string) => `INV-${paymentId.slice(0, 8).toUpperCase()}`;
const period = (days: number) => (days >= 28 && days <= 31 ? 'Monthly' : days >= 150 ? 'Full season' : `${days} days`);

async function call<T>(path: string, token?: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || data.error || `request failed (${res.status})`), { status: res.status, code: data.error });
  return data as T;
}

export async function loadPlans() {
  const d = await call<{ plans: V2Plan[]; manualAccounts?: { bkashNumber: string; bkashAccountType: string; nagadNumber: string; nagadAccountType: string; instructions: string }; onlineAvailable?: boolean }>('/api/v2/billing/plans');
  const plans: Plan[] = d.plans.map((p) => ({
    slug: p.code, tier: Number(p.price_paisa) === 0 ? 'free' : p.code, name: p.name, tagline: p.description || '', priceBdt: bdt(p.price_paisa), originalPriceBdt: null,
    billingPeriod: period(p.period_days), durationDays: p.period_days, badgeText: humanizeBadge(p.batch_code),
    features: p.features.map(humanizeFeature),
    batchCode: p.batch_code ?? null,
    registrationOpensAt: p.registration_opens_at ?? null,
    registrationClosesAt: p.registration_closes_at ?? null,
    registrationStatus: p.registration_status ?? 'always_open',
    benefitNotes: p.benefit_notes ?? null,
  }));
  const a = d.manualAccounts;
  const accounts: ManualAccounts | null = a ? { bkashNumber: a.bkashNumber, nagadNumber: a.nagadNumber, instructions: a.instructions,
    bkashAccountType: ACCOUNT_TYPE[a.bkashAccountType] ?? a.bkashAccountType, nagadAccountType: ACCOUNT_TYPE[a.nagadAccountType] ?? a.nagadAccountType } : null;
  return { plans, accounts, checkoutMode: d.onlineAvailable ? 'live_gateway' : 'manual_trxid' };
}

export async function loadCohorts(): Promise<PublicCohort[]> {
  const d = await call<{ cohorts: any[] }>('/api/v2/billing/cohorts');
  return (d.cohorts ?? []).map((c) => ({
    code: String(c.code),
    name: String(c.name),
    description: c.description ?? null,
    batchCode: c.batch_code ?? null,
    batchName: c.batch_name ?? null,
    planCode: c.plan_code ?? null,
    planName: c.plan_name ?? null,
    effectiveFeatures: Array.isArray(c.effective_features)
      ? c.effective_features.map(humanizeFeature)
      : [],
    registrationOpensAt: c.registration_opens_at,
    registrationClosesAt: c.registration_closes_at,
    startsAt: c.starts_at,
    endsAt: c.ends_at,
    maxSeats: c.max_seats === null || c.max_seats === undefined ? null : Number(c.max_seats),
    seatsRemaining: c.seats_remaining === null || c.seats_remaining === undefined ? null : Number(c.seats_remaining),
    registrationStatus: c.registration_status ?? 'open',
    allowFreeSelfEnroll: Boolean(c.allow_free_self_enroll),
    autoGrantOnPlan: Boolean(c.auto_grant_on_plan),
  }));
}

export async function registerForCohort(token: string, cohortCode: string) {
  return call<{ enrolled: boolean; cohortCode: string }>(`/api/v2/billing/cohorts/${encodeURIComponent(cohortCode)}/register`, token, {});
}

/** The signed-in learner's current access, cohort memberships, and recent payments. */
export async function loadMine(token: string, plans: Plan[]) {
  const d = await call<{
    entitlements: { features: string[]; validUntil: string };
    payments: V2Payment[];
    cohorts?: Array<{ cohort_code: string; cohort_name: string; status: string }>;
  }>('/api/v2/billing/me', token);
  const nameOf = (code: string) => plans.find((p) => p.slug === code)?.name ?? code;
  const transactions: Transaction[] = d.payments.map((p) => ({
    id: p.id, invoiceNumber: invoiceOf(p.id), planSlug: p.plan_code, planName: nameOf(p.plan_code), amountBdt: bdt(p.amount_paisa),
    paymentMethod: p.provider === 'sslcommerz' ? 'Online' : p.provider === 'manual' ? 'Manual' : p.provider,
    status: p.status === 'succeeded' ? 'verified' : p.status === 'pending' || p.status === 'under_review' ? 'pending' : 'failed', createdAt: p.created_at,
  }));
  const paid = d.payments.find((p) => p.status === 'succeeded');
  const activeCohorts = (d.cohorts ?? []).filter((c) => c.status === 'active');
  const subscription: Subscription | null = d.entitlements.features.length
    ? paid
      ? { planSlug: paid.plan_code, tier: paid.plan_code, planName: nameOf(paid.plan_code), status: 'active', expiresAt: d.entitlements.validUntil }
      : activeCohorts[0]
        ? { planSlug: activeCohorts[0].cohort_code, tier: 'cohort', planName: activeCohorts[0].cohort_name, status: 'active', expiresAt: d.entitlements.validUntil }
        : { planSlug: 'granted', tier: 'granted', planName: 'Granted Benefits', status: 'active', expiresAt: d.entitlements.validUntil }
    : null;
  return { subscription, transactions, activeCohortCodes: activeCohorts.map((c) => c.cohort_code) };
}

/** Checks a promo code against a plan for the signed-in learner; a refused code throws with the server's reason. */
export async function checkCoupon(token: string, code: string, planCode: string) {
  const d = await call<{ coupon: { code: string; discountPaisa: number; amountPaisa: number } }>('/api/v2/billing/coupons/check', token, { code, planCode });
  return { code: d.coupon.code, discountBdt: takaOf(d.coupon.discountPaisa), finalBdt: takaOf(d.coupon.amountPaisa) };
}

/** Online checkout (SSLCommerz): returns the gateway page to send the learner to. */
export async function startOnline(token: string, planCode: string, phone?: string, couponCode?: string) {
  const d = await call<{ gatewayUrl?: string }>('/api/v2/billing/checkout', token, {
    planCode,
    provider: 'sslcommerz',
    ...(phone ? { phone } : {}),
    ...(couponCode ? { couponCode } : {}),
  });
  if (!d.gatewayUrl) throw new Error('Could not start online payment.');
  return d.gatewayUrl;
}

/** Manual bKash / Nagad, step 1: open the checkout before any money is sent. The server answers with the exact amount
 *  to send (a few taka under the price, unique among open checkouts on that wallet, so the wallet SMS pins this payment)
 *  and when that amount runs out. Asking again with the same plan, wallet and number returns the same open checkout. */
export interface ManualCheckout { paymentId: string; planSlug: string; wallet: 'bkash' | 'nagad'; phone: string;
  amountPaisa: number; matchDiscountPaisa: number; expiresAt: string | null }
export async function openManual(token: string, planCode: string, wallet: 'bkash' | 'nagad', phone: string, couponCode?: string): Promise<ManualCheckout> {
  const d = await call<{ paymentId: string; amountPaisa: number; matchDiscountPaisa?: number; expiresAt?: string }>(
    '/api/v2/billing/checkout',
    token,
    { planCode, provider: 'manual', wallet, phone, ...(couponCode ? { couponCode } : {}) },
  );
  return { paymentId: d.paymentId, planSlug: planCode, wallet, phone, amountPaisa: Number(d.amountPaisa),
    matchDiscountPaisa: Number(d.matchDiscountPaisa ?? 0), expiresAt: d.expiresAt ?? null };
}

/** Manual bKash / Nagad, step 2: the TrxID from the SMS. Settled at once when the wallet's SMS already matched. */
export async function submitManualTrx(token: string, paymentId: string, txnId: string) {
  const r = await call<{ status: 'succeeded' | 'under_review' }>(`/api/v2/billing/payments/${paymentId}/manual`, token, { txnId });
  return { invoiceNumber: invoiceOf(paymentId), pending: r.status !== 'succeeded' };
}

/** Paisa to taka for display, keeping any paisa (the amount to send must be shown exactly). */
export const takaOf = (paisa: number) => paisa / 100;
