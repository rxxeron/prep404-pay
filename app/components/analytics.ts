"use client";

/**
 * Consent-gated analytics. Nothing loads until the visitor picks "Accept" in the
 * consent banner. Event names match the app's AnalyticsService
 * (lib/core/services/analytics_service.dart). Never send email, phone, name or TrxID.
 */
import type { PostHog } from "posthog-js";

export type Consent = "all" | "essential";
export type AnalyticsEvent = "landing_cta_clicked" | "checkout_viewed" | "payment_started" | "payment_result";
type Props = Record<string, string | number>;

export const CONSENT_KEY = "p404-consent";
const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY || "";
const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://eu.i.posthog.com";
const GA_ID = process.env.NEXT_PUBLIC_GA_ID || "";
const BLOCKED = new Set(["email", "phone", "name", "trxid", "password", "token"]);

let ph: PostHog | null = null;
let booting = false;
let ready = false;
let gaLoaded = false;
let gaWanted = false;
let storageBound = false;
let pendingId: string | null = null;
const queue: [AnalyticsEvent, Props][] = [];

type GtagWin = Window & { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void };

export function getConsent(): Consent | null {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === "all" || v === "essential" ? v : null;
  } catch {
    return null;
  }
}

export function setConsent(c: Consent) {
  try {
    localStorage.setItem(CONSENT_KEY, c);
  } catch {}
  if (c === "all") void boot();
  else ph?.opt_out_capturing();
}

/** Landing calls this so GA4 is only ever active on the landing route (`/`). */
export function enableGa(enabled = true) {
  gaWanted = enabled;
}

const SENSITIVE_PARAMS = ["paymentId", "invoice", "token", "access_token", "trxId", "trxid"];

function scrubUrl(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    const u = new URL(raw);
    for (const p of SENSITIVE_PARAMS) u.searchParams.delete(p);
    return u.toString();
  } catch {
    return raw;
  }
}

function clean(props: Props) {
  const out: Props = {};
  for (const [k, v] of Object.entries(props)) if (!BLOCKED.has(k.toLowerCase())) out[k] = v;
  return out;
}

function bindStorageRevocation() {
  if (storageBound || typeof window === "undefined") return;
  storageBound = true;
  window.addEventListener("storage", (e) => {
    if (e.key === CONSENT_KEY && e.newValue !== "all") ph?.opt_out_capturing();
  });
}

function loadGa() {
  if (gaLoaded || !GA_ID) return;
  gaLoaded = true;
  const w = window as GtagWin;
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
  document.head.appendChild(s);
  w.dataLayer = w.dataLayer || [];
  w.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params -- gtag expects the arguments object
    w.dataLayer!.push(arguments);
  };
  w.gtag("js", new Date());
  w.gtag("config", GA_ID, { anonymize_ip: true });
}

/** Loads PostHog (and GA4 when enabled and an ID is set) — only after consent. */
export async function boot() {
  if (ready || booting || typeof window === "undefined" || getConsent() !== "all") return;
  bindStorageRevocation();
  booting = true;
  try {
    if (gaWanted) loadGa();
    if (POSTHOG_KEY) {
      const { default: posthog } = await import("posthog-js");
      if (getConsent() !== "all") return;
      posthog.init(POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        person_profiles: "identified_only",
        autocapture: false,
        capture_pageview: true,
        disable_session_recording: true,
        mask_all_text: true,
        mask_all_element_attributes: true,
        session_recording: { maskAllInputs: true },
        before_send: (ev) => {
          if (!ev) return ev;
          for (const key of ["$current_url", "$referrer", "$initial_current_url", "$initial_referrer"]) {
            if (ev.properties?.[key]) ev.properties[key] = scrubUrl(ev.properties[key]);
          }
          return ev;
        },
      });
      posthog.opt_in_capturing();
      ph = posthog;
      if (pendingId) ph.identify(pendingId);
    }
    ready = true;
    for (const [e, p] of queue.splice(0)) track(e, p);
  } catch {
    // Failed chunk load stays retryable on next interaction / consent check.
  } finally {
    booting = false;
  }
}

export function track(event: AnalyticsEvent, props: Props = {}) {
  if (typeof window === "undefined" || getConsent() !== "all") return;
  if (!ready) {
    queue.push([event, props]);
    return;
  }
  const p = clean(props);
  ph?.capture(event, p);
  if (gaWanted) (window as GtagWin).gtag?.("event", event, p);
}

/** Identify by Supabase user id only — never email or phone. */
export function identify(supabaseUserId: string) {
  pendingId = supabaseUserId;
  if (getConsent() === "all") ph?.identify(supabaseUserId);
}
