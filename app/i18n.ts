import strings from './i18n.json';

export type Lang = 'en' | 'bn';
export const dict = strings;
export type Dict = typeof strings.en;

export function fmt(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}

export function bnDigits(s: string): string {
  return s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
}
