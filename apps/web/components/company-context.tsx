'use client';
import { createContext, useContext } from 'react';
import type { Role } from '@/lib/client';

export interface PlanStatus {
  status: 'TRIAL' | 'ACTIVE' | 'ENDED'; plan: 'STARTER' | 'BUSINESS' | 'ENTERPRISE' | null; interval: 'MONTH' | 'YEAR' | null;
  paidUntil: string | null; trialEndsAt: string; daysLeft: number; staffLimit: number | null; staffUsed: number;
  foundingUntil: string | null; canWork: boolean; practice: boolean;
}

export interface CompanyView {
  plan: PlanStatus;
  /** For the owner: the founding offer is open to them, with this many places left. */
  founding: { left: number } | null;
  board: { on: boolean; defaultOn: boolean; urgent: number };
  company: { id: string; name: string; phone: string; address: string; rcNumber: string; tin: string; bankName: string; accountName: string;
    accountNumber: string; invoiceNote: string; orderPrefix: string; practice: boolean; goalForStaff: boolean };
  setup: { hidden: boolean; steps: Record<'product' | 'customer' | 'order' | 'payment' | 'bank' | 'staff', boolean> } | null;
  deliveries: { send: number; way: number; doneToday: number };
  settings: { vatOn: boolean; vatRateBp: number; discountLimitBp: number | null; creditApproval: boolean; payDays: number };
  me: { id: string; name: string; role: Role; welcomed: boolean };
  counts: { products: number; customers: number; staff: number };
  stock: { valueKobo: string; low: number;
    lowItems: { id: string; name: string; spec: string; unit: string; inStore: string; alertAt: string }[] };
  sales: {
    hidden: boolean; receivedMonthKobo: string; receivedMonthCount: number; lateKobo: string; monthKobo: string; monthOrders: number; lastMonthKobo: string; owedKobo: string; owingCustomers: number; late: number; waiting: number;
    days: { day: string; kobo: string; received: string }[];
    owing: { id: string; name: string; owedKobo: string; dueOn: string; remindedAt: string | null }[];
    topProducts: { id: string; name: string; spec: string; unit: string; quantity: string; kobo: string }[];
    topCustomers: { id: string; name: string; orders: number; kobo: string }[];
    latest: { id: string; number: number; customer: string; createdAt: string; totalKobo: string; owedKobo: string; status: 'NEEDS_APPROVAL' | 'CONFIRMED' | 'CANCELLED'; payFirst: boolean }[];
  };
}
const Context = createContext<(CompanyView & { refresh: () => Promise<void> }) | null>(null);
export const CompanyProvider = Context.Provider;
export function useCompany() {
  const value = useContext(Context);
  if (!value) throw new Error('useCompany must be used inside a company page');
  return value;
}
