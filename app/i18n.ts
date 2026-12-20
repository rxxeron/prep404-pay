import strings from './i18n.json';
import bangla from './bn.json';

export type Lang = 'en' | 'bn';
export const dict = strings;
export type Dict = typeof strings.en;

export function fmt(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}

export function bnDigits(s: string): string {
  return s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
}

/** Bangla for text written in English here or sent by the API (plan and cohort names, features). Keyed by the English,
 *  so text that staff rewrite in admin shows as they wrote it instead of an outdated translation. */
export function translate(lang: Lang, s: string): string {
  return (lang === 'bn' && (bangla as Record<string, string>)[s]) || s;
}

/** A calendar date in Bangladesh, whatever the device's region or time zone: 1 Dec 2026 / ১ ডিসেম্বর, ২০২৬. */
export function shortDate(lang: Lang, iso: string): string {
  return new Date(iso).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
}
