"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { boot, enableGa, getConsent, setConsent, track } from "./analytics";

const copy = {
  en: {
    text: "We use privacy-friendly analytics to learn which pages help students. No names, phone numbers or payment IDs. Essential storage is always on.",
    accept: "Accept",
    essential: "Essential only",
  },
  bn: {
    text: "কোন পেজ শিক্ষার্থীদের কাজে আসে বুঝতে আমরা প্রাইভেসি-বান্ধব অ্যানালিটিক্স ব্যবহার করি। নাম, ফোন নম্বর বা পেমেন্ট আইডি নয়। জরুরি স্টোরেজ সবসময় চালু।",
    accept: "রাজি",
    essential: "শুধু জরুরি",
  },
};

/** One consent banner; nothing analytics-related loads until "Accept". `ga` = landing root (`/`) only. */
export default function ConsentBanner({ ga = false }: { ga?: boolean }) {
  const pathname = usePathname();
  const isLandingRoot = ga && (pathname === "/" || pathname === "");
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState<"en" | "bn">("en");

  useEffect(() => {
    const syncLang = () => setLang(document.documentElement.lang === "bn" ? "bn" : "en");
    syncLang();
    const obs = new MutationObserver(syncLang);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    enableGa(isLandingRoot);
    const c = getConsent();
    if (c === null) setOpen(true);
    else if (c === "all") void boot();
    if (!isLandingRoot) return;

    // Landing CTAs: any link carrying ?plan=… or pointing at /access-pass.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      const href = a?.getAttribute("href");
      if (!href) return;
      let plan: string | null = null;
      try {
        plan = href.startsWith("/access-pass") ? "access" : new URL(href, location.href).searchParams.get("plan");
      } catch {}
      if (plan) track("landing_cta_clicked", { plan });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [isLandingRoot]);

  if (!open) return null;
  const t = copy[lang];
  const choose = (c: "all" | "essential") => {
    setConsent(c);
    setOpen(false);
  };
  return (
    <div
      role="region"
      aria-label={lang === "bn" ? "কুকি সম্মতি" : "Cookie consent"}
      className="fixed inset-x-3 bottom-3 z-[60] mx-auto flex max-w-2xl flex-col gap-3 rounded-2xl border border-black/10 bg-white p-4 text-sm text-neutral-800 shadow-2xl sm:flex-row sm:items-center"
    >
      <p className="flex-1 leading-relaxed">{t.text}</p>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={() => choose("essential")} className="min-h-11 rounded-xl border border-neutral-300 px-4 font-semibold">
          {t.essential}
        </button>
        <button type="button" onClick={() => choose("all")} className="min-h-11 rounded-xl bg-[#1f1235] px-4 font-semibold text-white">
          {t.accept}
        </button>
      </div>
    </div>
  );
}
