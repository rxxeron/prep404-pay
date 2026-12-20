'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { identify, track } from './components/analytics';
import { AccessBar, useAccessPrefs } from './access-bar';
import { bnDigits, dict, fmt, shortDate, translate } from './i18n';
import {
  checkCoupon,
  loadCohorts,
  loadMine,
  loadPlans,
  registerForCohort,
  openManual,
  startOnline,
  submitManualTrx,
  takaOf,
  type ManualCheckout,
  type ManualAccounts,
  type Plan,
  type PublicCohort,
  type Subscription,
  type Transaction,
} from './api';

const WEB_URL = (process.env.NEXT_PUBLIC_WEB_URL || 'https://prep404.app').replace(/\/+$/, '');
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const TOKEN_STORAGE_KEY = 'prep404_web_pay_token';
// the open manual checkout, so a reload still shows the amount and deadline the learner was given
const MANUAL_STORAGE_KEY = 'prep404_web_pay_manual';

/** The signed-in account a token belongs to (its subject), so a saved checkout is only reused by the same learner. */
function accountOf(token: string | null): string | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1] ?? '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const sub = (JSON.parse(json) as { sub?: unknown }).sub;
    return typeof sub === 'string' && sub ? sub : null;
  } catch {
    return null;
  }
}

/** An open checkout, with the account that opened it. */
type SavedCheckout = ManualCheckout & { account: string | null };
const APP_RETURN_URI = 'com.rxxxeron.prep404://billing-return';

const SUPABASE_HOST = (() => {
  try {
    return SUPABASE_URL ? new URL(SUPABASE_URL).hostname : '';
  } catch {
    return '';
  }
})();

function safeHttpsRedirect(raw: string): string {
  const target = new URL(raw);
  if (target.protocol !== 'https:') throw new Error('Unsafe redirect protocol');
  return target.toString();
}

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
  const [entry, setEntry] = useState<'checking' | 'ok' | 'direct'>('checking');
  const plansRef = React.useRef<Plan[]>([]);
  plansRef.current = plans;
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
  const accessTokenRef = React.useRef<string | null>(null);
  accessTokenRef.current = accessToken;
  const [userEmail, setUserEmail] = useState<string>('');
  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [authBusy, setAuthBusy] = useState<boolean>(false);

  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [cohorts, setCohorts] = useState<PublicCohort[]>([]);
  const [cohortsError, setCohortsError] = useState<string | null>(null);
  const [activeCohortCodes, setActiveCohortCodes] = useState<string[]>([]);
  const [cohortBusyCode, setCohortBusyCode] = useState<string | null>(null);
  const [cohortNotice, setCohortNotice] = useState<string | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<'bKash' | 'Nagad'>('bKash');
  const [payerAccount, setPayerAccount] = useState<string>('');
  const [providerTrxId, setProviderTrxId] = useState<string>('');
  const [manual, setManualState] = useState<SavedCheckout | null>(null);
  const manualRef = React.useRef<SavedCheckout | null>(null);
  // goes up whenever the open checkout is dropped, so an amount request that was still waiting is ignored
  const manualGenRef = React.useRef(0);
  const [opening, setOpening] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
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
  const [couponInput, setCouponInput] = useState<string>('');
  const [couponBusy, setCouponBusy] = useState<boolean>(false);
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountBdt: number; finalBdt: number } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [tab, setTab] = useState<'online' | 'manual'>('manual');
  const [specialPlan, setSpecialPlan] = useState<'access' | 'free' | null>(null);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);
  const [prefs, setPrefs] = useAccessPrefs();
  const t = dict[prefs.lang];
  const tr = (s: string) => translate(prefs.lang, s);
  const num = (v: string | number) => (prefs.lang === 'bn' ? bnDigits(String(v)) : String(v));
  const money = (v: number) => `৳${num(v.toLocaleString('en-US'))}`;
  // the amount to send is shown to the paisa, since the wallet SMS has to match it exactly
  const exactMoney = (v: number) => (Number.isInteger(v) ? money(v) : `৳${num(v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}`);

  const paidPlans = useMemo(() => plans.filter((p) => p.tier !== 'free' && p.priceBdt > 0), [plans]);
  const selectedPlan = useMemo(
    () => paidPlans.find((p) => p.slug === selectedSlug) || paidPlans[0] || null,
    [paidPlans, selectedSlug],
  );

  // a code is checked for one plan and one learner, so changing either drops it and any check still on its way
  const couponGenRef = React.useRef(0);
  const planSlug = selectedPlan?.slug;
  useEffect(() => {
    couponGenRef.current++;
    setAppliedCoupon(null);
    setCouponError(null);
    setCouponBusy(false);
  }, [planSlug, accessToken]);

  const setManual = useCallback((m: SavedCheckout | null) => {
    if (!m) manualGenRef.current++;
    manualRef.current = m;
    setManualState(m);
    try {
      if (m) sessionStorage.setItem(MANUAL_STORAGE_KEY, JSON.stringify(m));
      else sessionStorage.removeItem(MANUAL_STORAGE_KEY);
    } catch {
      // storage can be off (private mode); the server still returns the same open checkout when asked again
    }
  }, []);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(MANUAL_STORAGE_KEY);
      if (!raw) return;
      const m = JSON.parse(raw) as SavedCheckout;
      // the account this visit signs in with: a token in the link, else the one kept in this tab
      const linkToken = new URLSearchParams(window.location.hash.slice(1)).get('access_token');
      const incoming = accountOf(linkToken || sessionStorage.getItem(TOKEN_STORAGE_KEY));
      if (incoming && m?.account !== incoming) {
        // another learner's checkout: drop it before it can change this visit's plan, wallet or number
        sessionStorage.removeItem(MANUAL_STORAGE_KEY);
        return;
      }
      if (m?.paymentId) {
        manualRef.current = m;
        setManualState(m);
        setSelectedSlug(m.planSlug);
        setPaymentMethod(m.wallet === 'nagad' ? 'Nagad' : 'bKash');
        setPayerAccount(m.phone);
      }
    } catch {
      // a broken saved value is ignored
    }
  }, []);

  // the amount belongs to one plan, wallet and number: changing any of them means asking for a new amount
  const walletKey = paymentMethod === 'bKash' ? 'bkash' : 'nagad';
  // and to the learner who opened it: another account signing in in this tab starts over
  useEffect(() => {
    if (!manual) return;
    const otherAccount = !!accessToken && manual.account !== accountOf(accessToken);
    if (otherAccount || (selectedPlan && (manual.planSlug !== selectedPlan.slug || manual.wallet !== walletKey || manual.phone !== normalizeBdPhone(payerAccount)))) {
      setManual(null);
    }
  }, [manual, selectedPlan, walletKey, payerAccount, accessToken, setManual]);

  // keeps the minutes-left line current while an amount is open
  useEffect(() => {
    if (!manual?.expiresAt) return;
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [manual?.expiresAt]);

  const viewedPlan = specialPlan ?? selectedPlan?.slug ?? null;
  useEffect(() => {
    if (viewedPlan) track('checkout_viewed', { plan: viewedPlan });
  }, [viewedPlan]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    // Unlisted: opened from the app (token in the hash), a plan link, a gateway return, or an existing session.
    const cameFromFlow = ['plan', 'cohort', 'status', 'payment', 'paymentId', 'method'].some((k) => params.has(k))
      || window.location.hash.includes('access_token=') || !!sessionStorage.getItem(TOKEN_STORAGE_KEY);
    setEntry(cameFromFlow ? 'ok' : 'direct');
    const v2Status = params.get('status');
    const paymentParam = params.get('payment') ?? (v2Status ? (v2Status === 'succeeded' ? 'success' : v2Status) : null);
    const v2Payment = params.get('paymentId');
    if (paymentParam) {
      setGatewayResult({ status: paymentParam, invoice: params.get('invoice') || (v2Payment ? `INV-${v2Payment.slice(0, 8).toUpperCase()}` : '') });
      track('payment_result', { status: paymentParam });
    }
    if (['payment', 'status', 'paymentId', 'invoice'].some((k) => params.has(k))) {
      params.delete('payment');
      params.delete('status');
      params.delete('paymentId');
      params.delete('invoice');
      const rest = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
    }
    // an open checkout saved in this tab wins over the link's plan and wallet, so a reload keeps its amount
    let hasSavedCheckout = false;
    try { hasSavedCheckout = !!sessionStorage.getItem(MANUAL_STORAGE_KEY); } catch { /* storage off */ }
    const planParam = params.get('plan');
    if (planParam === 'access' || planParam === 'free') setSpecialPlan(planParam);
    else if (planParam && !hasSavedCheckout) setSelectedSlug(planParam);
    const methodParam = params.get('method')?.toLowerCase();
    if (!hasSavedCheckout && methodParam === 'nagad') setPaymentMethod('Nagad');
    if (!hasSavedCheckout && methodParam === 'bkash') setPaymentMethod('bKash');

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

  const cohortsSeqRef = React.useRef(0);
  const accountSeqRef = React.useRef(0);

  const refreshCohorts = useCallback(async () => {
    const seq = ++cohortsSeqRef.current;
    setCohortsError(null);
    try {
      const list = await loadCohorts();
      if (cohortsSeqRef.current !== seq) return;
      setCohorts(list);
    } catch (err: any) {
      if (cohortsSeqRef.current !== seq) return;
      setCohortsError(err?.message || 'Could not load cohorts right now.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoadingPlans(true);
      try {
        const data = await loadPlans();
        if (!active) return;
        setPlans(data.plans);
        const paid = data.plans.filter((p: Plan) => p.tier !== 'free' && p.priceBdt > 0);
        if (paid.length > 0) {
          setSelectedSlug((cur) => {
            const key = cur.toLowerCase();
            if (paid.some((p: Plan) => p.slug === cur)) return cur;
            const seasonMatch = paid.find(
              (p: Plan) =>
                p.slug.toLowerCase() === `${key}_season` ||
                (p.slug.toLowerCase().includes(key) && p.slug.toLowerCase().includes('season')),
            );
            if (seasonMatch) return seasonMatch.slug;
            const loose = paid.find(
              (p: Plan) =>
                p.tier.toLowerCase() === key ||
                p.slug.toLowerCase().includes(key) ||
                p.name.toLowerCase().includes(key),
            );
            return loose ? loose.slug : paid[0].slug;
          });
        }
        if (data.accounts) {
          const { bkashNumber, nagadNumber } = data.accounts;
          setAccounts(data.accounts);
          // start on a wallet that can take the money, unless a checkout is already open on the other
          if (!manualRef.current && !bkashNumber !== !nagadNumber) setPaymentMethod(bkashNumber ? 'bKash' : 'Nagad');
        }
        setCheckoutMode(data.checkoutMode);
        if (data.checkoutMode === 'live_gateway') setTab('online');
      } catch {
        if (active) setError('Could not load plans from Prep404 API. Check your connection.');
      } finally {
        if (active) setLoadingPlans(false);
      }
    })();
    void refreshCohorts();
    return () => {
      active = false;
    };
  }, [refreshCohorts]);

  const loadAccountAndBilling = useCallback(async (token: string) => {
    if (accessTokenRef.current !== token) return;
    const seq = ++accountSeqRef.current;
    try {
      if (SUPABASE_URL && SUPABASE_ANON_KEY) {
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
        });
        if (accessTokenRef.current !== token || accountSeqRef.current !== seq) return;
        if (uRes.status === 401) {
          sessionStorage.removeItem(TOKEN_STORAGE_KEY);
          setManual(null);
          setAccessToken(null);
          return;
        }
        if (uRes.ok) {
          const uData = await uRes.json();
          if (accessTokenRef.current !== token || accountSeqRef.current !== seq) return;
          if (uData?.email) setUserEmail(uData.email);
          if (uData?.id) identify(uData.id);
        }
      }

      const mine = await loadMine(token, plansRef.current);
      if (accessTokenRef.current !== token || accountSeqRef.current !== seq) return;
      setSubscription(mine.subscription);
      setTransactions(mine.transactions);
      setActiveCohortCodes(mine.activeCohortCodes);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    if (accessToken) void loadAccountAndBilling(accessToken);
  }, [accessToken, loadAccountAndBilling, plans]);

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
    if (!SUPABASE_URL || !SUPABASE_HOST) {
      setError('Supabase web sign-in is not configured for this checkout portal.');
      return;
    }
    const redirectUrl = new URL(window.location.pathname, window.location.origin);
    const plan = new URLSearchParams(window.location.search).get('plan');
    if (plan) redirectUrl.searchParams.set('plan', plan);
    const authUrl = new URL('/auth/v1/authorize', SUPABASE_URL);
    authUrl.searchParams.set('provider', 'google');
    authUrl.searchParams.set('redirect_to', redirectUrl.toString());
    window.location.assign(safeHttpsRedirect(authUrl.toString()));
  };

  const handleSignOut = () => {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    setManual(null);
    setAccessToken(null);
    setUserEmail('');
      setSubscription(null);
      setTransactions([]);
      setActiveCohortCodes([]);
    };

  const handleJoinCohort = async (cohortCode: string) => {
    const token = accessTokenRef.current;
    if (!token) {
      setError(tr('Sign in first to enroll in a cohort.'));
      return;
    }
    if (cohortBusyCode !== null) return;
    setError(null);
    setCohortNotice(null);
    setCohortBusyCode(cohortCode);
    try {
      await registerForCohort(token, cohortCode);
      if (accessTokenRef.current !== token) return;
      setCohortNotice('Joined! Your benefits are now active.');
      await loadAccountAndBilling(token);
      await refreshCohorts();
    } catch (err: any) {
      if (accessTokenRef.current === token) {
        setError(err?.message || 'Unable to enroll in this cohort.');
      }
    } finally {
      setCohortBusyCode(null);
    }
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
    if (!accessToken || !selectedPlan || couponBusy) return;
    setError(null);
    setGatewayResult(null);
    track('payment_started', { method: 'gateway' });
    const phone = normalizeBdPhone(payerAccount);
    setGatewayBusy(true);
    try {
      const gatewayUrl = await startOnline(accessToken, selectedPlan.slug, isValidBdPhone(phone) ? phone : undefined, appliedCoupon?.code);
      window.location.assign(safeHttpsRedirect(gatewayUrl));
    } catch (err: any) {
      track('payment_result', { status: 'failed' });
      setError(err?.message || 'Could not start online payment.');
      setGatewayBusy(false);
    }
  };

  // an open or starting payment has its price set; changing the code would also drop the form that takes its TrxID
  const couponLocked = couponBusy || opening || submitting || gatewayBusy || !!manual;

  const applyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!selectedPlan || !code || couponLocked) return;
    if (!accessToken) {
      setCouponError('Sign in to use a promo code.');
      return;
    }
    const gen = ++couponGenRef.current;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const coupon = await checkCoupon(accessToken, code, selectedPlan.slug);
      if (couponGenRef.current !== gen) return;
      setAppliedCoupon(coupon);
    } catch (err: any) {
      if (couponGenRef.current !== gen) return;
      setAppliedCoupon(null);
      // the server's wrong-plan message lists internal plan codes
      setCouponError(err?.code === 'coupon_wrong_plan' ? 'This code doesn’t work on this plan.' : err?.message || 'Could not check this code. Try again.');
    } finally {
      if (couponGenRef.current === gen) setCouponBusy(false);
    }
  };

  const removeCoupon = () => {
    if (couponLocked) return;
    couponGenRef.current++;
    setCouponBusy(false);
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError(null);
  };

  /** Step 1: open the checkout first, so the learner sees the exact amount and deadline before sending anything. */
  const handleOpenManual = async () => {
    if (!accessToken || !selectedPlan || opening || submitting || couponBusy) return;
    setError(null);
    setSuccessInfo(null);
    const normalizedPhone = normalizeBdPhone(payerAccount);
    if (!isValidBdPhone(normalizedPhone)) {
      setError(t.enterPhoneFirst);
      return;
    }
    setOpening(true);
    track('payment_started', { method: paymentMethod.toLowerCase() });
    const token = accessToken;
    const gen = manualGenRef.current;
    try {
      const m = await openManual(token, selectedPlan.slug, walletKey, normalizedPhone, appliedCoupon?.code);
      // signed out, switched account or started over while waiting: this amount is no longer wanted
      if (accessTokenRef.current !== token || manualGenRef.current !== gen) return;
      setManual({ ...m, account: accountOf(token) });
      setNowMs(Date.now());
    } catch (err: any) {
      setError(err?.message || 'Could not start the payment.');
    } finally {
      setOpening(false);
    }
  };

  /** Step 2: the TrxID from the confirmation SMS, for the checkout opened above. */
  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !selectedPlan) return;
    if (!manual) {
      await handleOpenManual();
      return;
    }
    setError(null);
    setSuccessInfo(null);

    const trx = providerTrxId.trim().toUpperCase();
    if (trx.length < 6) {
      setError(`Enter the full ${paymentMethod} Transaction ID (TrxID) from your confirmation SMS.`);
      return;
    }

    setSubmitting(true);
    try {
      const paymentId = manual.paymentId;
      const r = await submitManualTrx(accessToken, paymentId, trx);
      setProviderTrxId('');
      track('payment_result', { status: r.pending ? 'pending' : 'success' });
      setSuccessInfo({ invoiceNumber: r.invoiceNumber, trxId: trx, method: paymentMethod, amount: takaOf(manual.amountPaisa), pending: r.pending });
      if (manualRef.current?.paymentId === paymentId) setManual(null);   // never drop a newer checkout
      await loadAccountAndBilling(accessToken);
    } catch (err: any) {
      track('payment_result', { status: 'failed' });
      setError(err?.message || 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const isBkash = paymentMethod === 'bKash';
  const activeNumber = isBkash ? accounts.bkashNumber : accounts.nagadNumber;
  const activeAccountType = isBkash ? accounts.bkashAccountType : accounts.nagadAccountType;
  const isMerchant = /\bmerchant\b/i.test(activeAccountType);
  const ussdCode = isBkash ? '*247#' : '*167#';
  const onlineAvailable = checkoutMode === 'live_gateway';
  // with no number to send to there is nothing to pay into; a checkout already open keeps its TrxID form
  const numberFor = { bKash: accounts.bkashNumber, Nagad: accounts.nagadNumber };
  const noWallets = plans.length > 0 && !accounts.bkashNumber && !accounts.nagadNumber;
  const sendMoneyOff = noWallets && !manual;
  const closed = tab === 'online' ? !onlineAvailable : sendMoneyOff;
  const trxClean = providerTrxId.trim();
  const trxLooksRight = /^[A-Za-z0-9]{8,12}$/.test(trxClean);
  const manualAmount = manual ? takaOf(manual.amountPaisa) : null;
  const manualExpired = Boolean(manual?.expiresAt && nowMs >= Date.parse(manual.expiresAt));
  const minutesLeft = manual?.expiresAt ? Math.max(0, Math.ceil((Date.parse(manual.expiresAt) - nowMs) / 60_000)) : null;
  const deadline = manual?.expiresAt
    ? new Date(manual.expiresAt).toLocaleTimeString(prefs.lang === 'bn' ? 'bn-BD' : 'en-BD', { hour: 'numeric', minute: '2-digit' })
    : null;
  // what the summary shows as the total: the exact amount to send once it's known
  const totalBdt = tab === 'manual' && manualAmount !== null ? manualAmount : appliedCoupon?.finalBdt ?? selectedPlan?.priceBdt ?? 0;
  const discount =
    selectedPlan?.originalPriceBdt && selectedPlan.originalPriceBdt > selectedPlan.priceBdt
      ? selectedPlan.originalPriceBdt - selectedPlan.priceBdt
      : 0;
  const savePct = selectedPlan && discount ? Math.round((discount / (selectedPlan.originalPriceBdt as number)) * 100) : 0;
  const done = successInfo ? !successInfo.pending : gatewayResult?.status === 'success';

  const card = 'rounded-3xl border border-[var(--line)] bg-[var(--card)]';
  const input =
    'h-12 w-full rounded-xl border border-[var(--line)] bg-[var(--card)] px-4 text-[var(--ink)] outline-none placeholder:text-[var(--muted)]/70 focus:border-[var(--brand)]';
  const label = 'mb-1.5 block text-sm font-bold';

  const shareLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}?plan=${selectedPlan?.slug ?? ''}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Prep404', url });
      else {
        await navigator.clipboard.writeText(url);
        setLinkCopied(true);
        setTimeout(() => setLinkCopied(false), 2000);
      }
    } catch {
      // user cancelled share
    }
  };

  const resetResult = () => {
    setGatewayResult(null);
    setSuccessInfo(null);
    setError(null);
    setGatewayBusy(false);
  };

  const primaryAction = () => {
    if (tab === 'online') void handleGatewayCheckout();
  };

  // ---------- Result screens ----------
  const resultView = (() => {
    const status = successInfo
      ? successInfo.pending
        ? 'pending'
        : 'success'
      : gatewayResult?.status;
    if (!status) return null;
    const invoice = successInfo?.invoiceNumber || gatewayResult?.invoice || '';
    const tone =
      status === 'success'
        ? { bg: 'var(--ok-soft)', fg: 'var(--ok)', icon: '✓', title: t.successTitle, body: t.successBody }
        : status === 'pending'
          ? { bg: 'var(--soft)', fg: 'var(--brand)', icon: '…', title: t.verifyingTitle, body: t.verifyingBody }
          : {
              bg: 'var(--bad-soft)',
              fg: 'var(--bad)',
              icon: '!',
              title: status === 'cancelled' ? t.cancelledTitle : t.failedTitle,
              body: t.failedBody,
            };
    return (
      <section role="status" aria-live="polite" className={`${card} mx-auto max-w-lg p-8 text-center sm:p-10`}>
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full" style={{ background: tone.bg }}>
          <span
            className={`flex h-14 w-14 items-center justify-center rounded-full text-2xl font-extrabold text-white ${status === 'pending' ? 'animate-pulse' : ''}`}
            style={{ background: tone.fg }}
          >
            {tone.icon}
          </span>
        </div>
        <h1 className="font-display mt-6 text-3xl font-extrabold">{tone.title}</h1>
        <p className="mt-2 text-[var(--muted)]">{tone.body}</p>
        {invoice && (
          <p className="mt-3 inline-block rounded-full bg-[var(--soft)] px-3 py-1 font-mono text-sm">
            {t.invoice} {invoice}
          </p>
        )}
        {status === 'pending' && successInfo && (
          <ul className="mx-auto mt-6 max-w-xs space-y-2 text-left text-sm">
            {[t.chkTrx, t.chkAmount, t.chkSender].map((c, i) => (
              <li key={c} className="flex items-center gap-2.5">
                <span
                  className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white"
                  style={{ background: i === 0 ? 'var(--ok)' : 'var(--line)' }}
                >
                  {i === 0 ? '✓' : ''}
                </span>
                {c}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-8 space-y-3">
          {status === 'success' || status === 'pending' ? (
            <a
              href={APP_RETURN_URI}
              className="block rounded-2xl bg-[var(--brand)] px-5 py-3.5 font-bold text-white hover:brightness-105"
            >
              {t.openApp}
            </a>
          ) : (
            <>
              <button
                type="button"
                onClick={resetResult}
                className="w-full rounded-2xl bg-[var(--brand)] px-5 py-3.5 font-bold text-white hover:brightness-105"
              >
                {t.tryAgain}
              </button>
              <button
                type="button"
                onClick={() => void shareLink()}
                className="w-full rounded-2xl border border-[var(--line)] px-5 py-3.5 font-bold"
              >
                {linkCopied ? t.linkCopied : t.shareLink}
              </button>
              <a
                href={`${WEB_URL}/access-pass`}
                className="block rounded-2xl bg-[var(--ok-soft)] px-5 py-3.5 text-sm font-medium text-[var(--ok)]"
              >
                {t.moneyTight}
              </a>
            </>
          )}
        </div>
      </section>
    );
  })();

  if (entry !== 'ok') {
    return (
      <main className="flex min-h-screen items-center justify-center p-6 text-center">
        {entry === 'direct' && (
          <div className="max-w-sm">
            <h1 className="font-display text-2xl font-extrabold">Prep404 Pay</h1>
            <p className="mt-3 text-sm text-[var(--muted)]">Open Prep404 and choose a plan to pay. This page opens from there.</p>
            <a href={WEB_URL} className="mt-6 inline-block rounded-xl bg-[var(--brand)] px-5 py-3 text-sm font-bold text-white">Go to Prep404</a>
          </div>
        )}
      </main>
    );
  }

  return (
    <div className="min-h-screen pb-10">
      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[var(--card)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
          <a href={WEB_URL} className="flex items-center gap-2.5">
            <img
              src={prefs.dark ? '/prep404_horizontal_light_text_sm.png' : '/prep404_horizontal_transparent_sm.png'}
              alt="Prep404"
              className="h-9 w-auto object-contain"
            />
            <span className="hidden items-center gap-1.5 rounded-full bg-[var(--ok-soft)] px-2.5 py-1 text-xs font-bold text-[var(--ok)] sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)]" />
              {t.secure}
            </span>
          </a>
          <ol className="hidden items-center gap-3 text-sm md:flex" aria-label="Progress">
            {[t.stepPlan, t.stepPay, t.stepDone].map((s, i) => {
              const state = done ? 'done' : i === 0 ? 'done' : i === 1 ? 'now' : 'next';
              return (
                <li key={s} className="flex items-center gap-2" aria-current={state === 'now' ? 'step' : undefined}>
                  {i > 0 && <span className={`h-0.5 w-10 ${state === 'next' ? 'bg-[var(--line)]' : 'bg-[var(--brand)]'}`} />}
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                      state === 'next' ? 'bg-[var(--soft)] text-[var(--muted)]' : 'bg-[var(--brand)] text-white'
                    }`}
                  >
                    {state === 'done' ? '✓' : num(i + 1)}
                  </span>
                  <span className={state === 'now' ? 'font-bold' : 'text-[var(--muted)]'}>{s}</span>
                </li>
              );
            })}
          </ol>
          {accessToken && userEmail ? (
            <span className="hidden max-w-[220px] truncate rounded-full bg-[var(--soft)] px-3 py-1.5 text-sm sm:block">{userEmail}</span>
          ) : (
            <span className="hidden text-sm text-[var(--muted)] sm:block">{t.help}</span>
          )}
        </div>
      </header>

      <div className="mx-auto flex max-w-6xl justify-end px-5 pt-4">
        <AccessBar prefs={prefs} setPrefs={setPrefs} t={t} />
      </div>

      <main className="mx-auto max-w-6xl px-5 pb-10 pt-4">
        {error && (
          <div role="alert" className="mb-6 rounded-2xl bg-[var(--bad-soft)] p-4 text-sm font-medium text-[var(--bad)]">
            {error}
          </div>
        )}

        {resultView ? (
          resultView
        ) : specialPlan ? (
          <section className={`${card} mx-auto max-w-lg p-8 text-center sm:p-10`}>
            <h1 className="font-display text-3xl font-extrabold">
              {specialPlan === 'access' ? t.accessTitle : t.freeTitle}
            </h1>
            <p className="mt-3 text-[var(--muted)]">{specialPlan === 'access' ? t.accessBody : t.freeBody}</p>
            <a
              href={specialPlan === 'access' ? `${WEB_URL}/access-pass` : APP_RETURN_URI}
              className="mt-8 block rounded-2xl px-5 py-3.5 font-bold text-white"
              style={{ background: specialPlan === 'access' ? 'var(--ok)' : 'var(--brand)' }}
            >
              {specialPlan === 'access' ? t.accessCta : t.openApp}
            </a>
          </section>
        ) : (
          <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
            <div className="space-y-8">
              <div>
                <h1 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
                  {t.upgradeTo} {selectedPlan ? tr(selectedPlan.name) : 'Prep404'}
                </h1>
                <p className="mt-3 text-[var(--muted)]">{t.subtitle}</p>
              </div>

              {/* Plans */}
              {loadingPlans ? (
                <div className={`${card} p-6 text-[var(--muted)]`}>{t.loadingPlans}</div>
              ) : (
                <div role="radiogroup" aria-label={t.stepPlan} className="grid gap-4 sm:grid-cols-3">
                  {paidPlans.map((plan) => {
                    const selected = selectedPlan?.slug === plan.slug;
                    const pct =
                      plan.originalPriceBdt && plan.originalPriceBdt > plan.priceBdt
                        ? Math.round(((plan.originalPriceBdt - plan.priceBdt) / plan.originalPriceBdt) * 100)
                        : 0;
                    return (
                      <button
                        key={plan.slug}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSelectedSlug(plan.slug)}
                        className={`relative rounded-3xl border-2 bg-[var(--card)] p-5 text-left transition ${
                          selected ? 'border-[var(--brand)] shadow-lg shadow-[var(--brand)]/10' : 'border-[var(--line)] hover:border-[var(--muted)]/40'
                        }`}
                      >
                        <span
                          className={`absolute right-5 top-5 h-5 w-5 rounded-full border-2 ${
                            selected ? 'border-[var(--brand)] bg-[var(--brand)] ring-4 ring-inset ring-[var(--card)]' : 'border-[var(--line)]'
                          }`}
                        />
                        <div className="pr-7 font-bold">{tr(plan.name)}</div>
                        <div className="mt-2 flex items-baseline gap-2">
                          <span className="font-display text-3xl font-extrabold">{money(plan.priceBdt)}</span>
                          {pct > 0 && (
                            <span className="text-sm text-[var(--muted)] line-through">{money(plan.originalPriceBdt as number)}</span>
                          )}
                        </div>
                        <div className="mt-1 text-sm text-[var(--muted)]">{tr(plan.tagline || plan.billingPeriod)}</div>
                        {plan.registrationStatus && plan.registrationStatus !== 'always_open' && (
                          <div className="mt-1 text-xs font-semibold text-[var(--brand)]">
                            {plan.registrationStatus === 'closed'
                              ? tr('Registration closed')
                              : plan.registrationStatus === 'upcoming'
                                ? plan.registrationOpensAt
                                  ? fmt(tr('Opens {d}'), { d: shortDate(prefs.lang, plan.registrationOpensAt) })
                                  : tr('Opening soon')
                                : plan.registrationClosesAt
                                  ? fmt(tr('Deadline {d}'), { d: shortDate(prefs.lang, plan.registrationClosesAt) })
                                  : tr('Registration open')}
                          </div>
                        )}
                        {(pct > 0 || plan.badgeText) && (
                          <span className="mt-3 inline-block rounded-full bg-[var(--ok-soft)] px-2.5 py-1 text-xs font-bold text-[var(--ok)]">
                            {pct > 0 ? `${t.save} ${num(pct)}%` : tr(plan.badgeText ?? '')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {(cohorts.length > 0 || cohortsError) && (
                <section className={`${card} p-6 sm:p-7`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-xl font-bold">{tr('Batches & Open Cohorts')}</h2>
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        {tr('Register during an open window or unlock included cohort benefits via your plan.')}
                      </p>
                    </div>
                    {cohortsError && (
                      <button
                        type="button"
                        onClick={() => void refreshCohorts()}
                        className="rounded-xl border border-[var(--line)] px-3 py-1.5 text-xs font-bold"
                      >
                        {tr('Retry')}
                      </button>
                    )}
                  </div>
                  {cohortsError && (
                    <div role="alert" className="mt-3 rounded-xl bg-[var(--bad-soft)] p-3 text-xs font-medium text-[var(--bad)]">
                      {cohortsError}
                    </div>
                  )}
                  {cohortNotice && (
                    <div className="mt-3 rounded-xl bg-[var(--ok-soft)] p-3 text-xs font-bold text-[var(--ok)]">{tr(cohortNotice)}</div>
                  )}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {cohorts.map((c) => {
                      const enrolled = activeCohortCodes.includes(c.code);
                      const isOpen = c.registrationStatus === 'open' || c.registrationStatus === 'always_open';
                      return (
                        <div key={c.code} className="flex flex-col justify-between rounded-2xl border border-[var(--line)] bg-[var(--soft)] p-4">
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-bold">{tr(c.name)}</div>
                              <span className="rounded-full bg-[var(--card)] px-2.5 py-0.5 text-[10px] font-bold uppercase text-[var(--brand)]">
                                {tr(c.registrationStatus).replace('_', ' ')}
                              </span>
                            </div>
                            {c.batchName && <div className="mt-0.5 text-xs text-[var(--muted)]">{tr(c.batchName)}</div>}
                            <div className="mt-1 text-xs text-[var(--muted)]">
                              {fmt(tr('Registration: {a} – {b}'), { a: shortDate(prefs.lang, c.registrationOpensAt), b: shortDate(prefs.lang, c.registrationClosesAt) })}
                              {c.seatsRemaining !== null ? ` · ${fmt(tr('{n} seats left'), { n: num(c.seatsRemaining) })}` : ''}
                            </div>
                            {c.effectiveFeatures.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1">
                                {c.effectiveFeatures.map((feat) => (
                                  <span key={feat} className="rounded-md bg-[var(--card)] px-2 py-0.5 text-[11px] font-semibold">
                                    {tr(feat)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="mt-3">
                            {enrolled ? (
                              <span className="inline-block rounded-xl bg-[var(--ok-soft)] px-3 py-1.5 text-xs font-bold text-[var(--ok)]">
                                {tr('Benefits Active ✓')}
                              </span>
                            ) : isOpen && c.allowFreeSelfEnroll ? (
                              <button
                                type="button"
                                disabled={cohortBusyCode !== null}
                                onClick={() => void handleJoinCohort(c.code)}
                                className="rounded-xl bg-[var(--brand)] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50"
                              >
                                {tr(cohortBusyCode === c.code ? 'Enrolling…' : 'Join Cohort')}
                              </button>
                            ) : isOpen && c.planCode ? (
                              <button
                                type="button"
                                onClick={() => setSelectedSlug(c.planCode!)}
                                className="rounded-xl border border-[var(--line)] bg-[var(--card)] px-3.5 py-2 text-xs font-bold"
                              >
                                {fmt(tr('Included with {p}'), { p: tr(c.planName || c.planCode) })}
                              </button>
                            ) : (
                              <span className="text-xs text-[var(--muted)]">
                                {tr(c.registrationStatus === 'upcoming' ? 'Opening soon' : 'Staff assigned / closed')}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Account */}
              <section className={`${card} p-6 sm:p-7`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-bold">{t.account}</h2>
                    <p className="mt-1 text-sm text-[var(--muted)]">
                      {accessToken
                        ? `${t.signedInAs} ${userEmail || '—'} · ${t.currentPlan}: ${tr(subscription?.planName || 'Free')}`
                        : t.accountHint}
                    </p>
                  </div>
                  {accessToken && (
                    <button type="button" onClick={handleSignOut} className="rounded-full border border-[var(--line)] px-4 py-2 text-sm">
                      {t.switchAccount}
                    </button>
                  )}
                </div>
                {!accessToken && (
                  <div className="mt-5 grid gap-5 md:grid-cols-2">
                    <form onSubmit={handlePasswordSignIn} className="space-y-3">
                      <label className="block">
                        <span className="sr-only">{t.email}</span>
                        <input type="email" required autoComplete="email" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} placeholder={t.email} className={input} />
                      </label>
                      <label className="block">
                        <span className="sr-only">{t.password}</span>
                        <input type="password" required autoComplete="current-password" value={passwordInput} onChange={(e) => setPasswordInput(e.target.value)} placeholder={t.password} className={input} />
                      </label>
                      <button type="submit" disabled={authBusy} className="h-12 w-full rounded-xl bg-[var(--plum-deep)] font-bold text-white disabled:opacity-50">
                        {authBusy ? t.signingIn : t.signIn}
                      </button>
                    </form>
                    <div className="flex items-center rounded-2xl bg-[var(--soft)] p-4">
                      <button type="button" onClick={handleGoogleSignIn} className="h-12 w-full rounded-xl border border-[var(--line)] bg-white font-bold text-gray-900">
                        {t.google}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Payment */}
              <section className={`${card} p-6 sm:p-7`}>
                <h2 className="font-display text-xl font-bold">{t.howPay}</h2>

                {/* Promo / Coupon Code */}
                {selectedPlan && (
                  <div className="mt-4 rounded-2xl border border-[var(--line)] bg-[var(--soft)] p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={couponInput}
                        onChange={(e) => {
                          setCouponInput(e.target.value.toUpperCase());
                          setCouponError(null);
                        }}
                        placeholder={tr('Promo / coupon code (optional)')}
                        aria-label={tr('Promo / coupon code (optional)')}
                        className="h-11 min-w-[180px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--card)] px-3.5 font-mono text-sm uppercase focus:border-[var(--brand)] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={couponLocked || !couponInput.trim()}
                        onClick={() => void applyCoupon()}
                        className="min-h-11 rounded-xl bg-[var(--brand)] px-4 text-sm font-bold text-white disabled:opacity-50"
                      >
                        {tr(couponBusy ? 'Checking…' : 'Apply')}
                      </button>
                      {appliedCoupon && (
                        <button
                          type="button"
                          disabled={couponLocked}
                          onClick={removeCoupon}
                          className="disabled:opacity-50 min-h-11 rounded-xl border border-[var(--line)] px-3 text-xs font-semibold"
                        >
                          {tr('Remove')}
                        </button>
                      )}
                    </div>
                    {appliedCoupon && (
                      <p role="status" className="mt-2 text-xs font-semibold text-[var(--ok)]">
                        {fmt(tr('{c} applied: {d} off'), { c: appliedCoupon.code, d: exactMoney(appliedCoupon.discountBdt) })}
                      </p>
                    )}
                    {manual && (
                      <p className="mt-2 text-xs text-[var(--muted)]">
                        {tr('The promo code can’t change while a payment is open. If you already sent the money, enter its TrxID below.')}
                      </p>
                    )}
                    {couponError && <p role="alert" className="mt-2 text-xs font-semibold text-[var(--bad)]">{tr(couponError)}</p>}
                  </div>
                )}
                <div role="tablist" className="mt-5 grid grid-cols-2 gap-1 rounded-2xl bg-[var(--soft)] p-1.5">
                  {(
                    [
                      ['online', t.payOnline, loadingPlans || onlineAvailable ? t.payOnlineSub : t.payOnlineOffSub],
                      ['manual', t.sendMoney, t.sendMoneySub],
                    ] as const
                  ).map(([key, title, sub]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={tab === key}
                      onClick={() => setTab(key)}
                      className={`rounded-xl px-4 py-3 text-left transition ${tab === key ? 'bg-[var(--card)] shadow-sm' : 'text-[var(--muted)]'}`}
                    >
                      <div className="font-bold">{title}</div>
                      <div className="text-xs opacity-80">{sub}</div>
                    </button>
                  ))}
                </div>

                {tab === 'online' ? (
                  <div className="mt-5 space-y-5" role="tabpanel">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {[
                        ['B', 'bKash', '#E2136E'],
                        ['N', 'Nagad', '#EC1D24'],
                        ['R', 'Rocket', '#8C3494'],
                        ['C', 'Visa / Master', '#4F8CFF'],
                      ].map(([k, n, c]) => (
                        <div key={n} className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--line)] p-4">
                          <span className="decor flex h-10 w-10 items-center justify-center rounded-xl font-bold text-white" style={{ background: c }}>
                            {k}
                          </span>
                          <span className="text-sm font-bold">{n}</span>
                        </div>
                      ))}
                    </div>
                    <p className="rounded-2xl bg-[var(--soft)] p-4 text-sm">{onlineAvailable ? t.onlineNote : noWallets ? t.payClosed : t.onlineOff}</p>
                    {onlineAvailable && (
                      <label className="block">
                        <span className={label}>{t.mobileForReceipt}</span>
                        <input type="tel" inputMode="tel" autoComplete="tel" value={payerAccount} onChange={(e) => setPayerAccount(e.target.value)} placeholder="01XXXXXXXXX" className={input} />
                      </label>
                    )}
                  </div>
                ) : sendMoneyOff ? (
                  <p role="tabpanel" className="mt-5 rounded-2xl bg-[var(--warn-soft)] p-4 text-sm font-medium">{t.payClosed}</p>
                ) : (
                  <form id="manual-form" onSubmit={handleCheckoutSubmit} className="mt-5 space-y-6" role="tabpanel">
                    <div className="inline-flex rounded-full bg-[var(--soft)] p-1">
                      {(['bKash', 'Nagad'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={paymentMethod === m}
                          disabled={!loadingPlans && !numberFor[m] && paymentMethod !== m}
                          onClick={() => setPaymentMethod(m)}
                          className={`rounded-full px-5 py-2 text-sm font-bold transition disabled:opacity-40 ${paymentMethod === m ? 'text-white' : 'text-[var(--muted)]'}`}
                          style={paymentMethod === m ? { background: m === 'bKash' ? '#E2136E' : '#EC1D24' } : undefined}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    <label className="block">
                      <span className={label}>{t.senderNumber}</span>
                      <input type="tel" inputMode="tel" required readOnly={noWallets} value={payerAccount} onChange={(e) => setPayerAccount(e.target.value)} placeholder="01XXXXXXXXX" className={input} />
                    </label>
                    {!manual ? (
                      <p className="rounded-2xl bg-[var(--soft)] p-4 text-sm">{t.firstStep}</p>
                    ) : (
                    <>
                    <div className="grid gap-6 md:grid-cols-[1fr_260px]">
                      <ol className="space-y-4">
                        {[
                          fmt(isMerchant ? t.sendStep1Merchant : t.sendStep1, { m: paymentMethod, u: ussdCode }),
                          fmt(t.sendStep2, { a: exactMoney(manualAmount ?? 0).slice(1), n: activeNumber || '—' }),
                          t.sendStep3,
                          t.sendStep4,
                        ].map((s, i) => (
                          <li key={i} className="flex items-start gap-3">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--plum)] text-sm font-bold text-white">
                              {num(i + 1)}
                            </span>
                            <span className="pt-0.5">{s}</span>
                          </li>
                        ))}
                      </ol>
                      <div
                        className="rounded-3xl border p-5 text-center"
                        style={{
                          background: isBkash ? '#fdeef5' : '#fff0ec',
                          borderColor: isBkash ? '#f5b5d1' : '#f8c2b5',
                          color: '#1c1020',
                        }}
                      >
                        <div className="text-sm font-bold" style={{ color: isBkash ? '#E2136E' : '#EC1D24' }}>
                          {paymentMethod} {isMerchant ? t.merchant : t.personal}
                        </div>
                        <div className="font-display mt-2 text-2xl font-extrabold tracking-wide">{activeNumber || t.notConfigured}</div>
                        {activeNumber && (
                          <button
                            type="button"
                            onClick={() => void copyText(activeNumber, paymentMethod)}
                            className="mt-3 rounded-xl border border-black/10 bg-white px-4 py-2 text-sm font-bold"
                          >
                            {copiedLabel === paymentMethod ? t.copied : t.copy}
                          </button>
                        )}
                      </div>
                    </div>
                    {manualExpired ? (
                      <div role="alert" className="rounded-2xl bg-[var(--bad-soft)] p-4 text-sm text-[var(--bad)]">
                        <p>{t.expired}</p>
                        <button type="button" onClick={() => void handleOpenManual()} disabled={opening || submitting} className="mt-3 rounded-xl bg-white px-4 py-2 font-bold text-gray-900 disabled:opacity-50">
                          {opening ? t.gettingAmount : t.newAmount}
                        </button>
                      </div>
                    ) : (
                      deadline && (
                        <p className="rounded-2xl bg-[var(--warn-soft)] p-4 text-sm font-bold">
                          {fmt(t.sendBy, { t: deadline, m: num(minutesLeft ?? 0) })}
                        </p>
                      )
                    )}
                    {manual.matchDiscountPaisa > 0 && (
                      <p className="text-xs text-[var(--muted)]">{fmt(t.matchOffNote, { d: num(takaOf(manual.matchDiscountPaisa)) })}</p>
                    )}
                    <div>
                      <label className="block">
                        <span className={label}>{t.trxid}</span>
                        <input
                          type="text"
                          required
                          value={providerTrxId}
                          onChange={(e) => setProviderTrxId(e.target.value)}
                          placeholder={isBkash ? 'BL94X7K2PQ' : '73A9K2M1'}
                          aria-describedby="trx-hint"
                          className={`${input} font-mono uppercase tracking-wider ${trxLooksRight ? 'border-[var(--ok)]' : ''}`}
                        />
                        {trxClean && (
                          <span id="trx-hint" className={`mt-1.5 block text-xs ${trxLooksRight ? 'text-[var(--ok)]' : 'text-[var(--muted)]'}`}>
                            {trxLooksRight ? `✓ ${fmt(t.looksRight, { n: num(trxClean.length) })}` : t.tooShort}
                          </span>
                        )}
                      </label>
                    </div>
                    {/* with no number set, a new amount can't be asked for, so leaving this form would lose it */}
                    {!noWallets && (
                      <button type="button" onClick={() => setManual(null)} className="text-sm font-bold text-[var(--brand)] underline">
                        {t.changeDetails}
                      </button>
                    )}
                    </>
                    )}
                    <p className="text-xs text-[var(--muted)]">{t.never}</p>
                  </form>
                )}
              </section>

              {accessToken && transactions.length > 0 && (
                <section className={`${card} p-6 sm:p-7`}>
                  <h2 className="font-display text-xl font-bold">{t.history}</h2>
                  <ul className="mt-4 divide-y divide-[var(--line)]">
                    {transactions.map((tx) => (
                      <li key={tx.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                        <div>
                          <div className="font-mono font-bold">
                            {tx.invoiceNumber} · {tr(tx.planName)} · {money(tx.amountBdt)}
                          </div>
                          <div className="text-[var(--muted)]">
                            {tx.paymentMethod} · {tx.providerTrxId || '—'}
                          </div>
                        </div>
                        <span
                          className="rounded-full px-3 py-1 text-xs font-bold capitalize"
                          style={{
                            background: tx.status === 'verified' ? 'var(--ok-soft)' : tx.status === 'pending' ? 'var(--warn-soft)' : 'var(--bad-soft)',
                            color: tx.status === 'verified' ? 'var(--ok)' : tx.status === 'pending' ? 'var(--brand)' : 'var(--bad)',
                          }}
                        >
                          {tx.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>

            {/* Summary */}
            <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
              <section className={`${card} p-6 shadow-xl shadow-[var(--plum)]/5`}>
                <h2 className="font-display text-xl font-bold">{t.orderSummary}</h2>
                <div className="mt-4 flex items-center gap-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[var(--line)] bg-[#FFF2DF]">
                    <img src="/prep404_square_logo_cream_sm.png" alt="Prep404 Logo" className="h-full w-full object-contain" />
                  </span>
                  <div>
                    <div className="font-bold">{selectedPlan ? tr(selectedPlan.name) : '—'}</div>
                    <div className="text-sm text-[var(--muted)]">{tr(selectedPlan?.billingPeriod ?? '')}</div>
                  </div>
                </div>
                <dl className="mt-5 space-y-2.5 border-b border-[var(--line)] pb-4 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-[var(--muted)]">{t.planPrice}</dt>
                    <dd>{money(selectedPlan?.originalPriceBdt && discount ? selectedPlan.originalPriceBdt : selectedPlan?.priceBdt ?? 0)}</dd>
                  </div>
                  {discount > 0 && (
                    <div className="flex justify-between">
                      <dt className="text-[var(--muted)]">
                        {t.discount} ({num(savePct)}%)
                      </dt>
                      <dd className="text-[var(--ok)]">− {money(discount)}</dd>
                    </div>
                  )}
                  {appliedCoupon && (
                    <div className="flex justify-between">
                      <dt className="text-[var(--muted)]">{fmt(tr('Promo code {c}'), { c: appliedCoupon.code })}</dt>
                      <dd className="text-[var(--ok)]">− {exactMoney(appliedCoupon.discountBdt)}</dd>
                    </div>
                  )}
                  {tab === 'manual' && manual && manual.matchDiscountPaisa > 0 && (
                    <div className="flex justify-between">
                      <dt className="text-[var(--muted)]">{t.matchOff}</dt>
                      <dd className="text-[var(--ok)]">− {exactMoney(takaOf(manual.matchDiscountPaisa))}</dd>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <dt className="text-[var(--muted)]">{t.gatewayFee}</dt>
                    <dd>{money(0)}</dd>
                  </div>
                </dl>
                <div className="mt-4 flex items-baseline justify-between">
                  <span className="font-bold">{t.total}</span>
                  <span className="font-display text-4xl font-extrabold">{exactMoney(totalBdt)}</span>
                </div>
                <button
                  type={tab === 'manual' ? 'submit' : 'button'}
                  form={tab === 'manual' ? 'manual-form' : undefined}
                  onClick={tab === 'online' ? primaryAction : undefined}
                  disabled={!accessToken || !selectedPlan || submitting || opening || gatewayBusy || couponBusy || loadingPlans || closed || (tab === 'manual' && !activeNumber && !manual)}
                  className="mt-5 h-14 w-full rounded-2xl bg-[var(--brand)] font-bold text-white shadow-lg shadow-[var(--brand)]/25 transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {closed && !loadingPlans
                    ? t.payClosedBtn
                    : !accessToken
                    ? t.signInFirst
                    : tab === 'online'
                      ? gatewayBusy
                        ? t.opening
                        : fmt(t.payWith, { a: exactMoney(totalBdt).slice(1) })
                      : !manual
                        ? opening
                          ? t.gettingAmount
                          : t.getAmount
                        : submitting
                          ? t.submitting
                          : fmt(t.submitTrx, { a: exactMoney(manualAmount ?? 0).slice(1), m: paymentMethod })}
                </button>
                <p className="mt-3 text-center text-xs text-[var(--muted)]">
                  {t.agree.split(/(\{\w+\})/).map((part) => {
                    const page = part === '{terms}' ? 'terms' : part === '{refund}' ? 'refund' : null;
                    return page ? (
                      <a key={page} href={`${WEB_URL}/${page}`} target="_blank" rel="noopener" className="font-semibold underline">
                        {t[page]}
                      </a>
                    ) : (
                      part
                    );
                  })}
                </p>
              </section>

              {selectedPlan && selectedPlan.features.length > 0 && (
                <section className={`${card} p-6`}>
                  <h2 className="font-bold">{t.unlock}</h2>
                  <ul className="mt-3 space-y-2 text-sm">
                    {selectedPlan.features.map((f) => (
                      <li key={f} className="flex gap-2">
                        <span className="text-[var(--ok)]" aria-hidden>
                          ✓
                        </span>
                        {tr(f)}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <a href={`${WEB_URL}/access-pass`} className="block rounded-2xl bg-[var(--ok-soft)] p-4 text-sm font-medium text-[var(--ok)]">
                {t.moneyTight}
              </a>
            </aside>
          </div>
        )}
      </main>

    </div>
  );
}
