'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';

interface Plan {
  slug: string;
  tier: string;
  name: string;
  tagline: string;
  priceBdt: number;
  originalPriceBdt?: number | null;
  billingPeriod: string;
  durationDays: number;
  badgeText?: string | null;
  features: string[];
}

interface ManualAccounts {
  bkashNumber: string;
  bkashAccountType: string;
  nagadNumber: string;
  nagadAccountType: string;
  instructions: string;
}

interface Transaction {
  id: string;
  invoiceNumber: string;
  planSlug: string;
  planName: string;
  amountBdt: number;
  paymentMethod: string;
  payerAccount?: string;
  providerTrxId?: string;
  status: string;
  createdAt: string;
}

interface Subscription {
  planSlug: string;
  tier: string;
  planName: string;
  status: string;
  expiresAt?: string | null;
}

const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'https://api.prep404.com').replace(/\/+$/, '');
const WEB_URL = (process.env.NEXT_PUBLIC_WEB_URL || 'https://prep404.com').replace(/\/+$/, '');
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const TOKEN_STORAGE_KEY = 'prep404_web_pay_token';
const APP_RETURN_URI = 'com.rxxxeron.prep404://billing-return';

function normalizeBdPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('8801') && digits.length === 13) return `0${digits.slice(2)}`;
  return digits;
}

function isValidBdPhone(raw: string): boolean {
  return /^01[3-9]\d{8}$/.test(normalizeBdPhone(raw));
}

export default function StandalonePayPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [accounts, setAccounts] = useState<ManualAccounts>({
    bkashNumber: '',
    bkashAccountType: 'Send Money (Personal)',
    nagadNumber: '',
    nagadAccountType: 'Send Money (Personal)',
    instructions: '',
  });
  const [checkoutMode, setCheckoutMode] = useState<string>('manual_trxid');
  const [selectedSlug, setSelectedSlug] = useState<string>('pro_season');
  const [loadingPlans, setLoadingPlans] = useState<boolean>(true);

  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string>('');
  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [authBusy, setAuthBusy] = useState<boolean>(false);

  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  const [paymentMethod, setPaymentMethod] = useState<'bKash' | 'Nagad'>('bKash');
  const [payerAccount, setPayerAccount] = useState<string>('');
  const [providerTrxId, setProviderTrxId] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{
    invoiceNumber: string;
    trxId: string;
    method: string;
    amount: number;
    pending: boolean;
  } | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [gatewayBusy, setGatewayBusy] = useState<boolean>(false);
  const [gatewayResult, setGatewayResult] = useState<{ status: string; invoice: string } | null>(null);

  const paidPlans = useMemo(() => plans.filter((p) => p.tier !== 'free' && p.priceBdt > 0), [plans]);
  const selectedPlan = useMemo(
    () => paidPlans.find((p) => p.slug === selectedSlug) || paidPlans[0] || null,
    [paidPlans, selectedSlug],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paymentParam = params.get('payment');
    if (paymentParam) {
      setGatewayResult({ status: paymentParam, invoice: params.get('invoice') || '' });
      params.delete('payment');
      params.delete('invoice');
      const rest = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
    }
    const planParam = params.get('plan');
    if (planParam) setSelectedSlug(planParam);
    const methodParam = params.get('method')?.toLowerCase();
    if (methodParam === 'nagad') setPaymentMethod('Nagad');
    if (methodParam === 'bkash') setPaymentMethod('bKash');

    const hash = window.location.hash;
    if (hash && hash.includes('access_token=')) {
      const hashParams = new URLSearchParams(hash.slice(1));
      const tok = hashParams.get('access_token');
      if (tok) {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, tok);
        setAccessToken(tok);
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        return;
      }
    }

    const saved = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (saved) setAccessToken(saved);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoadingPlans(true);
      try {
        const res = await fetch(`${API_URL}/api/v1/billing/plans`);
        const data = await res.json();
        if (!active) return;
        if (Array.isArray(data.plans)) {
          setPlans(data.plans);
          const paid = data.plans.filter((p: Plan) => p.tier !== 'free' && p.priceBdt > 0);
          if (paid.length > 0) {
            setSelectedSlug((cur) => (paid.some((p: Plan) => p.slug === cur) ? cur : paid[0].slug));
          }
        }
        if (data.manualPaymentAccounts) setAccounts(data.manualPaymentAccounts);
        if (data.checkoutMode) setCheckoutMode(data.checkoutMode);
      } catch {
        if (active) setError('Could not load plans from Prep404 API. Check your connection.');
      } finally {
        if (active) setLoadingPlans(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadAccountAndBilling = useCallback(async (token: string) => {
    try {
      if (SUPABASE_URL && SUPABASE_ANON_KEY) {
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
        });
        if (uRes.status === 401) {
          sessionStorage.removeItem(TOKEN_STORAGE_KEY);
          setAccessToken(null);
          return;
        }
        if (uRes.ok) {
          const uData = await uRes.json();
          if (uData?.email) setUserEmail(uData.email);
        }
      }

      const bRes = await fetch(`${API_URL}/api/v1/billing/my-subscription`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      if (bRes.ok) {
        const bData = await bRes.json();
        setSubscription(bData.subscription || null);
        setTransactions(Array.isArray(bData.transactions) ? bData.transactions : []);
      }
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    if (accessToken) void loadAccountAndBilling(accessToken);
  }, [accessToken, loadAccountAndBilling]);

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      setError('Supabase web sign-in is not configured for this checkout portal.');
      return;
    }
    setAuthBusy(true);
    setError(null);
    try {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailInput.trim(), password: passwordInput }),
      });
      const data = await res.json();
      if (!res.ok || !data.access_token) {
        throw new Error(data.error_description || data.msg || 'Invalid email or password');
      }
      sessionStorage.setItem(TOKEN_STORAGE_KEY, data.access_token);
      setAccessToken(data.access_token);
    } catch (err: any) {
      setError(err?.message || 'Sign-in failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignIn = () => {
    if (!SUPABASE_URL) {
      setError('Supabase web sign-in is not configured for this checkout portal.');
      return;
    }
    const redirectTo = window.location.origin + window.location.pathname + window.location.search;
    window.location.href = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}`;
  };

  const handleSignOut = () => {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    setAccessToken(null);
    setUserEmail('');
    setSubscription(null);
    setTransactions([]);
  };

  const copyText = async (value: string, label: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel(null), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleGatewayCheckout = async () => {
    if (!accessToken || !selectedPlan) return;
    setError(null);
    setGatewayResult(null);
    const phone = normalizeBdPhone(payerAccount);
    setGatewayBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/v1/billing/gateway/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ planSlug: selectedPlan.slug, ...(isValidBdPhone(phone) ? { phone } : {}) }),
      });
      const data = await res.json();
      if (!res.ok || !data.gatewayUrl) throw new Error(data.error || 'Could not start online payment.');
      window.location.assign(data.gatewayUrl);
    } catch (err: any) {
      setError(err?.message || 'Could not start online payment.');
      setGatewayBusy(false);
    }
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !selectedPlan) return;
    setError(null);
    setSuccessInfo(null);

    const normalizedPhone = normalizeBdPhone(payerAccount);
    const trx = providerTrxId.trim().toUpperCase();
    if (!isValidBdPhone(normalizedPhone)) {
      setError('Enter a valid 11-digit Bangladeshi mobile number (e.g. 017XXXXXXXX).');
      return;
    }
    if (checkoutMode !== 'sandbox' && trx.length < 6) {
      setError(`Enter the full ${paymentMethod} Transaction ID (TrxID) from your confirmation SMS.`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/api/v1/billing/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          planSlug: selectedPlan.slug,
          paymentMethod,
          payerAccount: normalizedPhone,
          ...(trx ? { providerTrxId: trx } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not submit payment.');
      }

      setProviderTrxId('');
      const pending = data.subscription?.status === 'pending' || data.transaction?.status === 'pending';
      setSuccessInfo({
        invoiceNumber: data.transaction?.invoiceNumber || 'INV',
        trxId: data.transaction?.providerTrxId || trx,
        method: paymentMethod,
        amount: selectedPlan.priceBdt,
        pending,
      });
      await loadAccountAndBilling(accessToken);
    } catch (err: any) {
      setError(err?.message || 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const isBkash = paymentMethod === 'bKash';
  const activeNumber = isBkash ? accounts.bkashNumber : accounts.nagadNumber;
  const activeAccountType = isBkash ? accounts.bkashAccountType : accounts.nagadAccountType;
  const isMerchantPayment =
    activeAccountType.toLowerCase().includes('merchant') || activeAccountType.toLowerCase().includes('payment');
  const ussdCode = isBkash ? '*247#' : '*167#';
  const actionVerb = isMerchantPayment ? 'Payment' : 'Send Money';

  return (
    <div className="min-h-screen bg-[#0B0F19] text-[#F9FAFB]">
      <header className="border-b border-gray-800 bg-[#0B0F19]/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
          <a href={WEB_URL} className="flex items-center gap-2.5">
            <span className="text-lg font-extrabold tracking-tight text-white">
              Prep<span className="text-[#F28C28]">404</span>
            </span>
            <span className="rounded-md border border-[#F28C28]/30 bg-[#F28C28]/10 px-2 py-0.5 text-[10px] font-bold uppercase text-[#F28C28]">
              Pay Portal
            </span>
          </a>
          <a
            href={APP_RETURN_URI}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
          >
            Return to Prep404 App
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-7 px-5 py-8">
        <div>
          <h1 className="text-2xl font-extrabold text-white sm:text-3xl">Prep404 Pass Payment Gateway</h1>
          <p className="mt-1.5 text-sm text-gray-400">
            Select your pass, choose <strong className="text-pink-400">bKash</strong> or{' '}
            <strong className="text-orange-400">Nagad</strong>, send the exact amount, and submit your TrxID.
          </p>
        </div>

        {gatewayResult && (
          <div
            role="status"
            className={`rounded-xl border p-4 text-sm ${
              gatewayResult.status === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : gatewayResult.status === 'pending'
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {gatewayResult.status === 'success' && 'Payment confirmed. Your plan is active now. Return to the Prep404 app.'}
            {gatewayResult.status === 'pending' && 'Payment received and being confirmed. This usually takes under a minute; refresh to check.'}
            {gatewayResult.status === 'cancelled' && 'Payment cancelled. You were not charged.'}
            {gatewayResult.status === 'failed' && 'Payment failed. You were not charged. Please try again.'}
            {gatewayResult.invoice && <span className="ml-1 opacity-70">({gatewayResult.invoice})</span>}
          </div>
        )}

        {accessToken && selectedPlan && checkoutMode === 'live_gateway' && (
          <div className="rounded-2xl border border-orange-500/30 bg-orange-500/10 p-5">
            <div className="text-sm font-bold text-white">Pay online — fastest</div>
            <p className="mt-1 text-xs text-gray-300">
              bKash, Nagad, Rocket or card through SSLCommerz. Your plan activates as soon as the payment is confirmed.
            </p>
            <button
              type="button"
              onClick={handleGatewayCheckout}
              disabled={gatewayBusy}
              className="mt-4 w-full rounded-xl bg-orange-500 px-4 py-3 text-sm font-bold text-white transition hover:bg-orange-400 disabled:opacity-60"
            >
              {gatewayBusy ? 'Opening secure payment…' : `Pay ৳${selectedPlan.priceBdt} online`}
            </button>
            <p className="mt-3 text-[11px] text-gray-400">Or send money manually and submit your TrxID below.</p>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        {successInfo && (
          <div
            role="status"
            className="space-y-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-6 text-sm text-emerald-100"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-base font-extrabold text-white">
                {successInfo.pending ? 'Payment Submitted for Verification' : 'Pass Activated!'}
              </div>
              <span className="rounded-lg bg-emerald-500/20 px-3 py-1 font-mono text-xs font-bold text-emerald-300">
                {successInfo.invoiceNumber}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-emerald-100/90">
              {successInfo.method} · ৳{successInfo.amount} · TrxID{' '}
              <span className="font-mono font-bold text-white">{successInfo.trxId}</span>.{' '}
              {successInfo.pending
                ? 'Our verification team will confirm your TrxID shortly and unlock your subscription automatically.'
                : 'Your Prep404 subscription is now active.'}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={APP_RETURN_URI}
                className="inline-flex items-center rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
              >
                Return to Prep404 App
              </a>
              <span className="text-[11px] text-emerald-200/80">
                The app refreshes automatically when you return.
              </span>
            </div>
          </div>
        )}

        {/* Step 1: Plan Selector */}
        <section className="space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400">1. Choose Your Plan</h2>
          {loadingPlans ? (
            <div className="rounded-2xl border border-gray-800 bg-gray-900/60 p-6 text-sm text-gray-400">Loading plans…</div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {paidPlans.map((plan) => {
                const selected = selectedPlan?.slug === plan.slug;
                return (
                  <button
                    key={plan.slug}
                    type="button"
                    onClick={() => setSelectedSlug(plan.slug)}
                    className={`rounded-2xl border p-5 text-left transition ${
                      selected
                        ? 'border-[#F28C28] bg-[#F28C28]/10'
                        : 'border-gray-800 bg-gray-900/60 hover:border-gray-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-base font-bold text-white">{plan.name}</div>
                        <div className="mt-0.5 text-xs text-gray-400">{plan.tagline}</div>
                      </div>
                      {plan.badgeText && (
                        <span className="rounded-md bg-[#F28C28]/20 px-2 py-0.5 text-[10px] font-bold text-[#F28C28]">
                          {plan.badgeText}
                        </span>
                      )}
                    </div>
                    <div className="mt-3 flex items-baseline gap-2">
                      <span className="text-2xl font-extrabold text-white">৳{plan.priceBdt}</span>
                      {plan.originalPriceBdt && plan.originalPriceBdt > plan.priceBdt && (
                        <span className="text-xs text-gray-500 line-through">৳{plan.originalPriceBdt}</span>
                      )}
                      <span className="text-xs text-gray-400">/ {plan.billingPeriod}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Step 2: Student Account */}
        <section className="rounded-2xl border border-gray-800 bg-gray-900/60 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400">2. Student Account</h2>
              <p className="mt-1 text-sm text-gray-300">
                {accessToken
                  ? `Signed in${userEmail ? ` as ${userEmail}` : ''} · Current pass: ${subscription?.planName || 'Free'} (${subscription?.status || 'active'})`
                  : 'Sign in with the same Prep404 account you use in the mobile app.'}
              </p>
            </div>
            {accessToken && (
              <button
                type="button"
                onClick={handleSignOut}
                className="rounded-lg border border-gray-700 px-3 py-1.5 text-xs text-gray-300 hover:border-gray-500"
              >
                Switch Account
              </button>
            )}
          </div>

          {!accessToken && (
            <div className="mt-5 grid gap-5 md:grid-cols-2">
              <form onSubmit={handlePasswordSignIn} className="space-y-3">
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="Account email"
                  className="h-11 w-full rounded-xl border border-gray-700 bg-[#0B0F19] px-3.5 text-sm text-white outline-none focus:border-[#F28C28]"
                />
                <input
                  type="password"
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Password"
                  className="h-11 w-full rounded-xl border border-gray-700 bg-[#0B0F19] px-3.5 text-sm text-white outline-none focus:border-[#F28C28]"
                />
                <button
                  type="submit"
                  disabled={authBusy}
                  className="h-11 w-full rounded-xl bg-[#F28C28] text-sm font-bold text-slate-950 hover:bg-[#ff9c3f] disabled:opacity-50"
                >
                  {authBusy ? 'Signing in…' : 'Sign In with Email'}
                </button>
              </form>

              <div className="flex flex-col justify-center gap-3 rounded-xl border border-gray-800 bg-[#0B0F19]/60 p-4">
                <p className="text-xs text-gray-400">Signed in with Google in the Prep404 app?</p>
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  className="h-11 rounded-xl border border-gray-600 bg-white px-4 text-sm font-bold text-gray-900 hover:bg-gray-100"
                >
                  Continue with Google
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Step 3: Branded bKash / Nagad Checkout Card */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400">
              3. Pay with {paymentMethod}
            </h2>
            <div className="inline-flex rounded-xl border border-gray-800 bg-gray-900 p-1">
              <button
                type="button"
                onClick={() => setPaymentMethod('bKash')}
                className={`rounded-lg px-5 py-2 text-xs font-extrabold transition ${
                  isBkash ? 'bg-[#E2136E] text-white shadow-md shadow-[#E2136E]/30' : 'text-gray-400 hover:text-white'
                }`}
              >
                bKash
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('Nagad')}
                className={`rounded-lg px-5 py-2 text-xs font-extrabold transition ${
                  !isBkash ? 'bg-gradient-to-r from-[#EC1D24] to-[#F7941D] text-white shadow-md shadow-[#F7941D]/30' : 'text-gray-400 hover:text-white'
                }`}
              >
                Nagad
              </button>
            </div>
          </div>

          <div
            className={`overflow-hidden rounded-3xl border shadow-2xl ${
              isBkash ? 'border-[#E2136E]/40 bg-[#140A12]' : 'border-[#F7941D]/40 bg-[#160D09]'
            }`}
          >
            <div
              className={`flex flex-wrap items-center justify-between gap-4 px-6 py-5 ${
                isBkash
                  ? 'bg-gradient-to-r from-[#E2136E] to-[#B80D58]'
                  : 'bg-gradient-to-r from-[#EC1D24] to-[#F7941D]'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-sm font-black tracking-tight shadow-sm">
                  <span className={isBkash ? 'text-[#E2136E]' : 'text-[#EC1D24]'}>
                    {isBkash ? 'bKash' : 'নগদ'}
                  </span>
                </div>
                <div>
                  <div className="text-base font-extrabold text-white">
                    {isBkash ? 'bKash Payment Checkout' : 'Nagad Payment Checkout'}
                  </div>
                  <div className="text-xs text-white/90">
                    Prep404 · {activeAccountType}
                  </div>
                </div>
              </div>
              <div className="rounded-2xl bg-black/25 px-4 py-2 text-right backdrop-blur-sm">
                <div className="text-[10px] font-bold uppercase tracking-wider text-white/80">Total Payable</div>
                <div className="text-xl font-black text-white">৳{selectedPlan?.priceBdt ?? 0}</div>
              </div>
            </div>

            <div className="grid gap-6 p-6 lg:grid-cols-2">
              <div className="space-y-4">
                <div className="rounded-2xl border border-white/10 bg-black/35 p-4">
                  <div className="flex items-center justify-between text-xs text-gray-300">
                    <span>{paymentMethod} Account ({activeAccountType})</span>
                    <span className="font-mono text-[11px] text-gray-400">USSD: {ussdCode}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <span className="font-mono text-2xl font-black tracking-wide text-white">
                      {activeNumber || 'Number not configured'}
                    </span>
                    {activeNumber && (
                      <button
                        type="button"
                        onClick={() => void copyText(activeNumber, paymentMethod)}
                        className={`rounded-xl px-3.5 py-2 text-xs font-bold text-white transition ${
                          isBkash ? 'bg-[#E2136E] hover:bg-[#c81061]' : 'bg-[#EC1D24] hover:bg-[#d1181e]'
                        }`}
                      >
                        {copiedLabel === paymentMethod ? 'Copied!' : 'Copy Number'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-black/25 p-4">
                  <div className="mb-3 text-xs font-bold uppercase tracking-wider text-gray-300">
                    Exact {paymentMethod} Steps
                  </div>
                  <ol className="space-y-2.5 text-xs text-gray-200">
                    <li className="flex gap-2.5">
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${isBkash ? 'bg-[#E2136E]' : 'bg-[#EC1D24]'}`}>1</span>
                      <span>Open your <strong>{paymentMethod} App</strong> or dial <strong className="font-mono">{ussdCode}</strong>.</span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${isBkash ? 'bg-[#E2136E]' : 'bg-[#EC1D24]'}`}>2</span>
                      <span>Tap <strong>{actionVerb}</strong> and enter <strong className="font-mono">{activeNumber || 'the Prep404 number'}</strong>.</span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${isBkash ? 'bg-[#E2136E]' : 'bg-[#EC1D24]'}`}>3</span>
                      <span>
                        Enter exact amount <strong>৳{selectedPlan?.priceBdt ?? 0}</strong>
                        {isMerchantPayment ? ' (Reference: Prep404)' : ''}, then confirm with your PIN.
                      </span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${isBkash ? 'bg-[#E2136E]' : 'bg-[#EC1D24]'}`}>4</span>
                      <span>Copy the <strong>Transaction ID (TrxID)</strong> from the confirmation screen/SMS and submit it on the right.</span>
                    </li>
                  </ol>
                  {accounts.instructions && (
                    <p className="mt-3 whitespace-pre-wrap border-t border-white/10 pt-3 text-[11px] leading-relaxed text-gray-400">
                      {accounts.instructions}
                    </p>
                  )}
                </div>
              </div>

              <form onSubmit={handleCheckoutSubmit} className="flex flex-col justify-between space-y-4 rounded-2xl border border-white/10 bg-black/35 p-5">
                <div className="space-y-4">
                  <div className="text-sm font-bold text-white">
                    Verify Your {paymentMethod} Payment
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-300">
                      Your {paymentMethod} Account Number
                    </label>
                    <input
                      type="tel"
                      required
                      value={payerAccount}
                      onChange={(e) => setPayerAccount(e.target.value)}
                      placeholder="01XXXXXXXXX"
                      className="mt-1.5 h-12 w-full rounded-xl border border-white/15 bg-[#0B0F19] px-4 font-mono text-sm text-white outline-none focus:border-white/40"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-300">
                      {paymentMethod} Transaction ID (TrxID) {checkoutMode === 'sandbox' ? '(Optional in Sandbox)' : ''}
                    </label>
                    <input
                      type="text"
                      required={checkoutMode !== 'sandbox'}
                      value={providerTrxId}
                      onChange={(e) => setProviderTrxId(e.target.value)}
                      placeholder={isBkash ? 'e.g. BL94X7K2PQ' : 'e.g. 73A9K2M1'}
                      className="mt-1.5 h-12 w-full rounded-xl border border-white/15 bg-[#0B0F19] px-4 font-mono text-sm uppercase tracking-wider text-white outline-none focus:border-white/40"
                    />
                  </div>
                </div>

                <div className="space-y-2 pt-2">
                  <button
                    type="submit"
                    disabled={!accessToken || !selectedPlan || submitting}
                    className={`h-12 w-full rounded-xl text-sm font-extrabold text-white shadow-lg transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      isBkash
                        ? 'bg-[#E2136E] hover:bg-[#c81061] shadow-[#E2136E]/25'
                        : 'bg-gradient-to-r from-[#EC1D24] to-[#F7941D] hover:opacity-95 shadow-[#F7941D]/25'
                    }`}
                  >
                    {!accessToken
                      ? 'Sign In Above to Submit'
                      : submitting
                        ? 'Submitting TrxID…'
                        : `Confirm ${paymentMethod} Payment (৳${selectedPlan?.priceBdt || 0})`}
                  </button>
                  <p className="text-center text-[11px] text-gray-400">
                    Never share your {paymentMethod} PIN or OTP with anyone.
                  </p>
                </div>
              </form>
            </div>
          </div>
        </section>

        {/* Transaction History */}
        {accessToken && transactions.length > 0 && (
          <section className="rounded-2xl border border-gray-800 bg-gray-900/60 p-6">
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400">Your Recent Submissions</h2>
            <div className="mt-4 divide-y divide-gray-800">
              {transactions.map((tx) => (
                <div key={tx.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                  <div>
                    <div className="font-mono font-bold text-white">
                      {tx.invoiceNumber} · {tx.planName} (৳{tx.amountBdt})
                    </div>
                    <div className="mt-0.5 text-gray-400">
                      {tx.paymentMethod} · TrxID: <span className="font-mono text-gray-200">{tx.providerTrxId || '—'}</span>
                    </div>
                  </div>
                  <span
                    className={`rounded-md px-2.5 py-1 text-[11px] font-bold uppercase ${
                      tx.status === 'verified'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : tx.status === 'pending'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {tx.status}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
