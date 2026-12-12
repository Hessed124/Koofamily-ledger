export type Kind = 'expense' | 'income' | 'transfer';
export type Scope = 'shared' | 'personal';
export type Source = 'manual' | 'notification' | 'banksalad';
export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface Household {
  id: string;
  name: string;
  invite_code: string;
  monthly_income_target: number | null;
}

export interface Member {
  household_id: string;
  user_id: string;
  display_name: string;
  color: string;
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
}

export interface Budget {
  household_id: string;
  major: string;
  monthly_amount: number;
}
