import { SERVICE_ICONS, SERVICE_KEYS, type Services } from './types';

export function hm(sec: number): string {
  const m = Math.round(sec / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export function km1(v: number): string {
  return v.toFixed(1);
}

export function int(v: number): string {
  return Math.round(v).toLocaleString('en-CA');
}

export function icons(s: Services): string {
  return SERVICE_KEYS.filter((k) => s[k]).map((k) => SERVICE_ICONS[k]).join(' ');
}

export function niceDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export const DAY_COLORS = ['#e4572e', '#2e86ab', '#6a994e', '#a23b72', '#f18f01', '#3d5a80', '#c1121f', '#588157', '#7b2cbf', '#0081a7'];
export const dayColor = (i: number) => DAY_COLORS[i % DAY_COLORS.length];
