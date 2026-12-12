import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { BaseRate, Budget, Household, Loan, Member, Prepayment, RateOverride, SyncStatus, Transaction } from './types';

export interface LedgerState {
  household: Household | null;
  members: Member[];
  transactions: Transaction[];
  budgets: Budget[];
  loans: Loan[];
  overrides: RateOverride[];
  prepayments: Prepayment[];
  baseRates: BaseRate[];
  status: SyncStatus;
  loaded: boolean;
  userId: string;
  reload: () => Promise<void>;
}

export const LedgerContext = createContext<LedgerState | null>(null);

export function useLedger(): LedgerState {
  const v = useContext(LedgerContext);
  if (!v) throw new Error('LedgerContext missing');
  return v;
}

function normalizeTx(t: Transaction): Transaction {
  return {
    ...t,
    amount: Number(t.amount),
    principal_part: t.principal_part == null ? null : Number(t.principal_part),
    interest_part: t.interest_part == null ? null : Number(t.interest_part),
  };
}

function normalizeLoan(l: Loan): Loan {
  const n = (v: unknown) => (v == null ? null : Number(v));
  return { ...l, principal: Number(l.principal), fixed_rate: n(l.fixed_rate), spread: n(l.spread) };
}

/** 대출에 필요한 기준금리만 (대출 시작 1년 전부터) */
async function fetchBaseRates(loans: Loan[]): Promise<BaseRate[]> {
  const idx = [...new Set(loans.map((l) => l.base_index).filter((x): x is NonNullable<Loan['base_index']> => !!x && x !== 'manual'))];
  if (!idx.length) {
    // 대출이 없어도 화면에 최신 기준금리를 보여주기 위해 최근 것만
    const { data } = await supabase.from('base_rates').select('*').order('effective_date', { ascending: false }).limit(40);
    return ((data ?? []) as BaseRate[]).map((r) => ({ ...r, rate: Number(r.rate) }));
  }
  const earliest = loans.map((l) => l.start_date).sort()[0];
  const since = `${Number(earliest.slice(0, 4)) - 1}${earliest.slice(4)}`;
  const out: BaseRate[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from('base_rates')
      .select('*')
      .in('index_code', [...idx, 'cofix_new', 'cd91'])
      .gte('effective_date', since)
      .order('effective_date')
      .range(from, from + 999);
    out.push(...((data ?? []) as BaseRate[]).map((r) => ({ ...r, rate: Number(r.rate) })));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Supabase 는 한 번에 1000행까지 주므로 나눠서 받는다 */
async function fetchAllTransactions(householdId: string, sinceIso: string): Promise<Transaction[]> {
  const out: Transaction[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('household_id', householdId)
      .gte('occurred_at', sinceIso)
      .order('occurred_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...((data ?? []) as Transaction[]).map(normalizeTx));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

export function useLedgerLoader(userId: string): LedgerState {
  const [household, setHousehold] = useState<Household | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [overrides, setOverrides] = useState<RateOverride[]>([]);
  const [prepayments, setPrepayments] = useState<Prepayment[]>([]);
  const [baseRates, setBaseRates] = useState<BaseRate[]>([]);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [loaded, setLoaded] = useState(false);
  const running = useRef(false);

  const reload = useCallback(async () => {
    if (running.current) return;
    if (!navigator.onLine) {
      setStatus('offline');
      return;
    }
    running.current = true;
    setStatus('syncing');
    try {
      const { data: me } = await supabase
        .from('household_members')
        .select('household_id')
        .eq('user_id', userId)
        .maybeSingle();
      if (!me) {
        setHousehold(null);
        setStatus('synced');
        return;
      }
      const hid = me.household_id as string;
      // 최근 13개월 (전년 동월 비교까지)
      const since = new Date();
      since.setMonth(since.getMonth() - 13, 1);
      since.setHours(0, 0, 0, 0);
      const [h, m, b, t, l] = await Promise.all([
        supabase.from('households').select('*').eq('id', hid).single(),
        supabase.from('household_members').select('household_id,user_id,display_name,color').eq('household_id', hid),
        supabase.from('budgets').select('*').eq('household_id', hid),
        fetchAllTransactions(hid, since.toISOString()),
        supabase.from('loans').select('*').eq('household_id', hid).order('start_date'),
      ]);
      const loanRows = ((l.data ?? []) as Loan[]).map(normalizeLoan);
      const ids = loanRows.map((x) => x.id);
      const [ov, pp, br] = await Promise.all([
        ids.length ? supabase.from('loan_rate_overrides').select('*').in('loan_id', ids) : Promise.resolve({ data: [] }),
        ids.length ? supabase.from('loan_prepayments').select('*').in('loan_id', ids) : Promise.resolve({ data: [] }),
        fetchBaseRates(loanRows),
      ]);
      setLoans(loanRows);
      setOverrides(((ov.data ?? []) as RateOverride[]).map((o) => ({ ...o, rate: Number(o.rate) })));
      setPrepayments(((pp.data ?? []) as Prepayment[]).map((p) => ({ ...p, amount: Number(p.amount), fee: Number(p.fee) })));
      setBaseRates(br);
      setHousehold(h.data as Household);
      setMembers((m.data ?? []) as Member[]);
      setBudgets(((b.data ?? []) as Budget[]).map((x) => ({ ...x, monthly_amount: Number(x.monthly_amount) })));
      setTransactions(t);
      setStatus('synced');
    } catch {
      setStatus('error');
    } finally {
      running.current = false;
      setLoaded(true);
    }
  }, [userId]);

  useEffect(() => {
    reload();
    const onOnline = () => reload();
    const onOffline = () => setStatus('offline');
    const onFocus = () => reload();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocus);
    };
  }, [reload]);

  // 실시간: 상대방 폰에서 결제 알림이 들어오면 바로 반영
  useEffect(() => {
    if (!household) return;
    const ch = supabase
      .channel(`tx-${household.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transactions', filter: `household_id=eq.${household.id}` },
        (payload) => {
          setTransactions((prev) => {
            if (payload.eventType === 'DELETE') {
              const id = (payload.old as { id: string }).id;
              return prev.filter((t) => t.id !== id);
            }
            const row = normalizeTx(payload.new as Transaction);
            const rest = prev.filter((t) => t.id !== row.id);
            return [row, ...rest].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
          });
        },
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loans', filter: `household_id=eq.${household.id}` }, () => reload())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'base_rates' }, () => reload())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [household, reload]);

  return { household, members, transactions, budgets, loans, overrides, prepayments, baseRates, status, loaded, userId, reload };
}

// ---------- 쓰기 ----------

export type TxInput = Omit<Transaction, 'id' | 'created_at' | 'household_id' | 'dedupe_key' | 'raw'> & {
  raw?: string | null;
  dedupe_key?: string | null;
};

export async function saveTransaction(householdId: string, input: TxInput, id?: string) {
  const row = { ...input, household_id: householdId };
  const q = id
    ? supabase.from('transactions').update(row).eq('id', id)
    : supabase.from('transactions').insert(row);
  const { error } = await q;
  if (error) throw error;
}

export async function deleteTransaction(id: string) {
  const { error } = await supabase.from('transactions').delete().eq('id', id);
  if (error) throw error;
}

/** 카테고리를 고치면 같은 가맹점은 다음부터 그 카테고리로 들어오게 학습 */
export async function learnMerchant(
  householdId: string,
  merchant: string,
  major: string,
  minor: string | null,
  fixed: boolean,
) {
  if (!merchant.trim()) return;
  await supabase
    .from('merchant_rules')
    .upsert({ household_id: householdId, merchant: merchant.trim(), major, minor, fixed });
}

export async function saveBudget(householdId: string, major: string, amount: number) {
  if (amount <= 0) {
    await supabase.from('budgets').delete().eq('household_id', householdId).eq('major', major);
  } else {
    await supabase.from('budgets').upsert({ household_id: householdId, major, monthly_amount: amount });
  }
}

// ---------- 대출 ----------

export type LoanInput = Omit<Loan, 'id' | 'household_id'>;

export async function saveLoan(householdId: string, input: LoanInput, id?: string) {
  const row = { ...input, household_id: householdId };
  const { error } = id ? await supabase.from('loans').update(row).eq('id', id) : await supabase.from('loans').insert(row);
  if (error) throw error;
}

export async function deleteLoan(id: string) {
  const { error } = await supabase.from('loans').delete().eq('id', id);
  if (error) throw error;
}

export async function saveRateOverride(loanId: string, effectiveDate: string, rate: number, memo?: string) {
  const { error } = await supabase
    .from('loan_rate_overrides')
    .upsert({ loan_id: loanId, effective_date: effectiveDate, rate, memo: memo ?? null });
  if (error) throw error;
}

export async function deleteRateOverride(loanId: string, effectiveDate: string) {
  await supabase.from('loan_rate_overrides').delete().eq('loan_id', loanId).eq('effective_date', effectiveDate);
}

export async function addPrepayment(loanId: string, paidOn: string, amount: number, fee: number) {
  const { error } = await supabase.from('loan_prepayments').insert({ loan_id: loanId, paid_on: paidOn, amount, fee });
  if (error) throw error;
}

export async function deletePrepayment(id: string) {
  await supabase.from('loan_prepayments').delete().eq('id', id);
}

/** 대출 상환 기록 (지출이 아님: 원금은 빚 감소, 이자는 금융비용) */
export async function recordRepayment(
  householdId: string,
  loan: Loan,
  p: { date: string; principal: number; interest: number; owner: string | null; existingTxId?: string },
) {
  const row = {
    household_id: householdId,
    owner_user_id: p.owner,
    occurred_at: new Date(`${p.date}T09:00:00`).toISOString(),
    kind: 'repayment',
    amount: p.principal + p.interest,
    major: '대출상환',
    minor: loan.name,
    merchant: loan.lender ?? loan.name,
    fixed: true,
    scope: 'shared',
    loan_id: loan.id,
    principal_part: p.principal,
    interest_part: p.interest,
  };
  const { error } = p.existingTxId
    ? await supabase.from('transactions').update(row).eq('id', p.existingTxId)
    : await supabase.from('transactions').insert({ ...row, source: 'manual' });
  if (error) throw error;
}

/** 기준금리 지금 새로고침 (rates-sync 함수 호출) */
export async function refreshRates() {
  const { error } = await supabase.functions.invoke('rates-sync', { body: {} });
  if (error) throw error;
}
