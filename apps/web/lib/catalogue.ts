'use client';
import { useEffect, useState } from 'react';

export interface Product {
  id: string; name: string; spec: string; unit: string; decimals: 0 | 3; priceKobo: string; trackStock: boolean;
  inStore: string; alertAt: string | null; active: boolean; version: number; low: boolean;
}
export interface StockMove { id: string; kind: 'OPENING' | 'ADDED' | 'CORRECTED' | 'LOADED' | 'RETURNED' | 'UNLOADED'; change: string; after: string; reason: string; note: string; date: string; who: string }
export interface CustomerRow { id: string; name: string; contactName: string; phone: string; creditLimitKobo: string; mainAddress: string | null }
export interface Customer { id: string; name: string; contactName: string; phone: string; email: string; creditLimitKobo: string; version: number }
export interface Site { id: string; address: string; landmark: string; receiverName: string; receiverPhone: string; version: number }

export const UNITS = ['piece', 'bag', 'roll', 'tonne', 'load', 'sheet', 'length', 'trip'];
export const REASONS = ['Broken in the store', 'Sold without recording', 'Missing', 'Counted wrongly before', 'Other'];

export const productName = (p: { name: string; spec: string }) => (p.spec ? `${p.name}, ${p.spec}` : p.name);

const commas = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** "2100000" kobo → "₦21,000". Kobo only shows when there is some. */
export function money(kobo: string) {
  const negative = kobo.startsWith('-');
  const digits = (negative ? kobo.slice(1) : kobo).padStart(3, '0');
  const naira = digits.slice(0, -2).replace(/^0+(?=\d)/, '');
  const part = digits.slice(-2);
  return `${negative ? '-' : ''}₦${commas(naira)}${part === '00' ? '' : `.${part}`}`;
}

/** Kobo → what goes back in a price box, e.g. "21000" or "21000.50". */
export const moneyBox = (kobo: string) => money(kobo).replace(/[₦,]/g, '');

/** "1070.000" → "1,070", "12.500" → "12.5", "-4.000" → "-4". */
export function amount(value: string) {
  const negative = value.startsWith('-');
  const [whole, part = ''] = (negative ? value.slice(1) : value).split('.');
  const rest = part.replace(/0+$/, '');
  return `${negative ? '-' : ''}${commas(whole!)}${rest ? `.${rest}` : ''}`;
}
export const plural = (unit: string, n: string) => (Number(n) === 1 ? unit : unit.endsWith('s') ? unit : `${unit}s`);

/** Turns a typed count into a number for showing "new count" previews. Returns null when it is not a number. */
export function typed(text: string) {
  const clean = text.replace(/,/g, '').trim();
  return /^\d{1,12}(\.\d{1,3})?$/.test(clean) ? Number(clean) : null;
}
export const showNumber = (n: number) => amount(n.toFixed(3));

/** An id for one save. The same id is sent again on retry, so a save never happens twice. */
export function newRequestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Waits until the person stops typing for a moment before searching. */
export function useTyped(value: string, wait = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), wait);
    return () => clearTimeout(t);
  }, [value, wait]);
  return settled;
}
