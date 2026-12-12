export type Kind = 'expense' | 'income' | 'transfer' | 'repayment' | 'refund';
export type Scope = 'shared' | 'personal';
export type Source = 'manual' | 'notification' | 'banksalad';
export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface Household {
  id: string;
  name: string;
  invite_code: string;
  monthly_income_target: number | null;
  business_tax_rate?: number;
  business_keywords?: string[];
}

export interface Member {
  household_id: string;
  user_id: string;
  display_name: string;
  color: string;
  annual_salary?: number | null;
}

export interface Transaction {
  id: string;
  household_id: string;
  owner_user_id: string | null;
  occurred_at: string;
  kind: Kind;
  amount: number;
  major: string;
  minor: string | null;
  merchant: string;
  method: string | null;
  memo: string | null;
  scope: Scope;
  fixed: boolean;
  source: Source;
  raw: string | null;
  dedupe_key: string | null;
  created_at: string;
  /** 대출 상환일 때: 어떤 대출인지, 원금/이자 */
  loan_id?: string | null;
  principal_part?: number | null;
  interest_part?: number | null;
  /** 개인 용돈으로 사용 (상대에게 숨김) */
  private?: boolean;
  /** 사업 거래 */
  business?: boolean;
  card_id?: string | null;
  installment_months?: number | null;
  installment_interest?: boolean;
  tags?: string[];
  /** 환불일 때 원래 결제 */
  refund_of?: string | null;
  recurring_id?: string | null;
  bs_category?: string | null;
  bs_minor?: string | null;
}

export interface Card {
  id: string;
  household_id: string;
  owner_user_id: string | null;
  name: string;
  card_type: 'credit' | 'check';
  pay_day: number;
  cycle_start_day: number;
  cycle_month_offset: number;
  performance_target: number | null;
  method_aliases: string[];
  allowance_card: boolean;
  active: boolean;
  memo: string | null;
}

export interface RecurringRule {
  id: string;
  household_id: string;
  owner_user_id: string | null;
  name: string;
  kind: 'expense' | 'income' | 'transfer';
  amount: number;
  major: string;
  minor: string | null;
  day_of_month: number;
  fixed: boolean;
  business: boolean;
  start_month: string;
  end_month: string | null;
  last_generated: string | null;
  active: boolean;
}

/** 가족별 분류. minor 가 '' 이면 대분류 줄 */
export interface Category {
  id: string;
  household_id: string;
  kind: 'expense' | 'income';
  major: string;
  minor: string;
  color: string | null;
  fixed: boolean;
  regular: boolean;
  system: boolean;
  sort: number;
}

export interface CategoryMap {
  household_id: string;
  bs_category: string;
  bs_minor: string;
  major: string;
  minor: string | null;
}

/** 카드별 사용액 (숨김 포함 합계) */
export interface CardUsage {
  card_id: string;
  amount: number;
}

/** 카드별 결제월 청구 예정 (숨김 포함 합계) */
export interface CardBill {
  card_id: string;
  bill_month: string;
  lump: number;
  installment: number;
  installment_left: number;
}

export interface Budget {
  household_id: string;
  major: string;
  monthly_amount: number;
}

export type { Loan, BaseRate, RateOverride, Prepayment } from './lib/loanSchedule';
