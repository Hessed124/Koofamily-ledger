import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { Budget, Household, Member, SyncStatus, Transaction } from './types';

export interface LedgerState {
  household: Household | null;
  members: Member[];
  transactions: Transaction[];
  budgets: Budget[];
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
    out.push(...((data ?? []) as Transaction[]).map((t) => ({ ...t, amount: Number(t.amount) })));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

export function useLedgerLoader(userId: string): LedgerState {
  const [household, setHousehold] = useState<Household | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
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
      const [h, m, b, t] = await Promise.all([
        supabase.from('households').select('*').eq('id', hid).single(),
        supabase.from('household_members').select('household_id,user_id,display_name,color').eq('household_id', hid),
        supabase.from('budgets').select('*').eq('household_id', hid),
        fetchAllTransactions(hid, since.toISOString()),
      ]);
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
            const row = payload.new as Transaction;
            row.amount = Number(row.amount);
            const rest = prev.filter((t) => t.id !== row.id);
            return [row, ...rest].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
          });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [household]);

  return { household, members, transactions, budgets, status, loaded, userId, reload };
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
