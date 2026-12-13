'use client';

import React, { useEffect, useState } from 'react';
import type { Dict, Lang } from './i18n';

const SCALES = [1, 1.15, 1.3];
const PREFS_KEY = 'prep404_access_prefs';

interface Prefs {
  lang: Lang;
  scale: number;
  dark: boolean;
  lowData: boolean;
}

export function useAccessPrefs() {
  const [prefs, setPrefs] = useState<Prefs>({ lang: 'en', scale: 1, dark: false, lowData: false });
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(PREFS_KEY);
      if (saved) {
        setPrefs((p) => ({ ...p, ...JSON.parse(saved) }));
        setHydrated(true);
        return;
      }
    } catch {
      // ignore
    }
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    const lang: Lang = navigator.language?.toLowerCase().startsWith('bn') ? 'bn' : 'en';
    setPrefs((p) => ({ ...p, dark, lang }));
    setHydrated(true);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = prefs.dark ? 'dark' : 'light';
    root.dataset.lowdata = String(prefs.lowData);
    root.style.setProperty('--text-scale', String(prefs.scale));
    root.lang = prefs.lang;
    if (!hydrated) return;
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }, [prefs, hydrated]);

  return [prefs, setPrefs] as const;
}

export function AccessBar({
  prefs,
  setPrefs,
  t,
}: {
  prefs: Prefs;
  setPrefs: React.Dispatch<React.SetStateAction<Prefs>>;
  t: Dict;
}) {
  const nextScale = () => {
    const i = SCALES.indexOf(prefs.scale);
    setPrefs({ ...prefs, scale: SCALES[(i + 1) % SCALES.length] });
  };
  const btn = 'rounded-full px-3.5 py-2 text-sm font-medium transition hover:bg-white/10';
  return (
    <div
      role="toolbar"
      aria-label={t.access}
      className="fixed bottom-5 right-5 z-50 flex items-center gap-1 rounded-full bg-[var(--plum-deep)] p-1.5 text-white shadow-2xl shadow-black/25"
    >
      <button
        type="button"
        onClick={() => setPrefs({ ...prefs, lang: prefs.lang === 'en' ? 'bn' : 'en' })}
        className="rounded-full bg-[var(--brand)] px-3.5 py-2 text-sm font-semibold"
        aria-label={prefs.lang === 'en' ? 'বাংলায় দেখুন' : 'Switch to English'}
      >
        {prefs.lang === 'en' ? 'বাংলা' : 'English'}
      </button>
      <button type="button" onClick={nextScale} className={btn} aria-label={`${t.textSize}: ${Math.round(prefs.scale * 100)}%`}>
        Aa{prefs.scale > 1 ? '+' : ''}
      </button>
      <button
        type="button"
        onClick={() => setPrefs({ ...prefs, dark: !prefs.dark })}
        className={btn}
        aria-pressed={prefs.dark}
        aria-label={t.dark}
      >
        ◐
      </button>
      <button
        type="button"
        onClick={() => setPrefs({ ...prefs, lowData: !prefs.lowData })}
        className={`${btn} ${prefs.lowData ? 'bg-white/15' : ''}`}
        aria-pressed={prefs.lowData}
        aria-label={t.lowData}
      >
        2G
      </button>
    </div>
  );
}
