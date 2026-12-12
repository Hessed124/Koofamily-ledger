import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase';
import {
  BaseRate,
  Budget,
  Card,
  CardBill,
  CardUsage,
  Category,
  CategoryMap,
  Household,
  Loan,
  Member,
  Prepayment,
  RateOverride,
  RecurringRule,
  SyncStatus,
  Transaction,
} from './types';
import { monthKey, shiftMonth } from './utils';
import { setBusinessTaxRate } from './insights';
import type { LoanBalance } from './lib/loanStatus';
import { CategoryGroup, EXTRA_COLORS, setCategoryGroups } from '../supabase/functions/_shared/categories.ts';

export interface LedgerState {
  household: Household | null;
  members: Member[];
  /** 가족이 함께 보는 내역 (숨김 거래 제외) */
  transactions: Transaction[];
  /** 내 숨김 거래 (개인 용돈 사용) */
  privateTx: Transaction[];
  budgets: Budget[];
  cards: Card[];
  recurring: RecurringRule[];
  categoryMaps: CategoryMap[];
  /** 가족별 분류 (대분류 줄 + 소분류 줄) */
  categories: Category[];
  /** 카드 실적: 이번 달 / 지난달 사용액, 올해 사용액 (숨김 포함 합계) */
  cardUsage: { thisMonth: CardUsage[]; lastMonth: CardUsage[]; year: CardUsage[] };
  cardBills: CardBill[];
  loans: Loan[];
  overrides: RateOverride[];
  prepayments: Prepayment[];
  /** 은행 앱에서 본 실제 남은 원금 기록 */
  loanBalances: LoanBalance[];
  /** 대출에 연결된 상환 기록 전체 (13개월 창 밖의 것까지) */
  loanTx: Transaction[];
  baseRates: BaseRate[];
  status: SyncStatus;
  loaded: boolean;
  userId: string;
  reload: () => Promise<void>;
  /** 지운 내역을 화면에서 바로 뺀다 */
  removeTx: (id: string) => void;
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
    tags: t.tags ?? [],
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
  const [cards, setCards] = useState<Card[]>([]);
  const [recurring, setRecurring] = useState<RecurringRule[]>([]);
  const [categoryMaps, setCategoryMaps] = useState<CategoryMap[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [cardUsage, setCardUsage] = useState<LedgerState['cardUsage']>({ thisMonth: [], lastMonth: [], year: [] });
  const [cardBills, setCardBills] = useState<CardBill[]>([]);
  const recurringDone = useRef(false);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [overrides, setOverrides] = useState<RateOverride[]>([]);
  const [prepayments, setPrepayments] = useState<Prepayment[]>([]);
  const [loanBalances, setLoanBalances] = useState<LoanBalance[]>([]);
  const [loanTxAll, setLoanTxAll] = useState<Transaction[]>([]);
  const [baseRates, setBaseRates] = useState<BaseRate[]>([]);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [loaded, setLoaded] = useState(false);
  const running = useRef(false);

  /** 카드 실적·청구 예정 (숨김 거래까지 더한 합계만 서버에서 받는다) */
  const loadCardStats = useCallback(async () => {
    const now = new Date();
    const thisM = monthKey(now);
    const iso = (mk: string) => new Date(`${mk}-01T00:00:00`).toISOString();
    const [a, b, y, bills] = await Promise.all([
      supabase.rpc('card_usage', { p_from: iso(thisM), p_to: iso(shiftMonth(thisM, 1)) }),
      supabase.rpc('card_usage', { p_from: iso(shiftMonth(thisM, -1)), p_to: iso(thisM) }),
      supabase.rpc('card_usage', { p_from: iso(`${now.getFullYear()}-01`), p_to: iso(`${now.getFullYear() + 1}-01`) }),
      supabase.rpc('card_bills', { p_from: `${shiftMonth(thisM, -1)}-01`, p_to: `${shiftMonth(thisM, 61)}-01` }),
    ]);
    const u = (r: { data: unknown }) => ((r.data ?? []) as CardUsage[]).map((x) => ({ ...x, amount: Number(x.amount) }));
    setCardUsage({ thisMonth: u(a), lastMonth: u(b), year: u(y) });
    setCardBills(
      ((bills.data ?? []) as CardBill[]).map((x) => ({
        ...x,
        lump: Number(x.lump),
        installment: Number(x.installment),
        installment_left: Number(x.installment_left),
      })),
    );
  }, []);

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
      // 날짜가 된 반복 거래(자동이체·용돈)를 먼저 채운다 (하루 한 번 서버에서도 돈다)
      if (!recurringDone.current) {
        recurringDone.current = true;
        await supabase.rpc('generate_recurring', { p_household: hid });
      }
      // 최근 13개월 (전년 동월 비교까지)
      const since = new Date();
      since.setMonth(since.getMonth() - 13, 1);
      since.setHours(0, 0, 0, 0);
      const [h, m, b, t, l] = await Promise.all([
        supabase.from('households').select('*').eq('id', hid).single(),
        supabase.from('household_members').select('household_id,user_id,display_name,color,annual_salary').eq('household_id', hid),
        supabase.from('budgets').select('*').eq('household_id', hid),
        fetchAllTransactions(hid, since.toISOString()),
        supabase.from('loans').select('*').eq('household_id', hid).order('start_date'),
      ]);
      let cats = await supabase.from('categories').select('*').eq('household_id', hid).order('sort').order('created_at');
      if (!cats.error && !(cats.data ?? []).length) {
        // 처음 쓰는 가족: 기본 분류 만들기
        await supabase.rpc('seed_categories', { p_household: hid });
        cats = await supabase.from('categories').select('*').eq('household_id', hid).order('sort').order('created_at');
      }
      if (!cats.error) {
        const rows = (cats.data ?? []) as Category[];
        applyCategories(rows);
        setCategories(rows);
      }
      const [cd, rr, cm] = await Promise.all([
        supabase.from('cards').select('*').eq('household_id', hid).order('created_at'),
        supabase.from('recurring_rules').select('*').eq('household_id', hid).order('day_of_month'),
        supabase.from('category_maps').select('*').eq('household_id', hid),
      ]);
      setCards(((cd.data ?? []) as Card[]).map((c) => ({ ...c, performance_target: c.performance_target == null ? null : Number(c.performance_target) })));
      setRecurring(((rr.data ?? []) as RecurringRule[]).map((r) => ({ ...r, amount: Number(r.amount) })));
      setCategoryMaps((cm.data ?? []) as CategoryMap[]);
      await loadCardStats();
      const loanRows = ((l.data ?? []) as Loan[]).map(normalizeLoan);
      const ids = loanRows.map((x) => x.id);
      const [ov, pp, br, lb, lt] = await Promise.all([
        ids.length ? supabase.from('loan_rate_overrides').select('*').in('loan_id', ids) : Promise.resolve({ data: [] }),
        ids.length ? supabase.from('loan_prepayments').select('*').in('loan_id', ids) : Promise.resolve({ data: [] }),
        fetchBaseRates(loanRows),
        ids.length ? supabase.from('loan_balances').select('*').in('loan_id', ids) : Promise.resolve({ data: [] }),
        ids.length
          ? supabase.from('transactions').select('*').in('loan_id', ids).eq('kind', 'repayment')
          : Promise.resolve({ data: [] }),
      ]);
      setLoanBalances(((lb.data ?? []) as LoanBalance[]).map((x) => ({ ...x, balance: Number(x.balance) })));
      setLoanTxAll(((lt.data ?? []) as Transaction[]).map(normalizeTx));
      setLoans(loanRows);
      setOverrides(((ov.data ?? []) as RateOverride[]).map((o) => ({ ...o, rate: Number(o.rate) })));
      setPrepayments(((pp.data ?? []) as Prepayment[]).map((p) => ({ ...p, amount: Number(p.amount), fee: Number(p.fee) })));
      setBaseRates(br);
      setBusinessTaxRate((h.data as Household | null)?.business_tax_rate);
      setHousehold(h.data as Household);
      setMembers(((m.data ?? []) as Member[]).map((x) => ({ ...x, annual_salary: x.annual_salary == null ? null : Number(x.annual_salary) })));
      setBudgets(((b.data ?? []) as Budget[]).map((x) => ({ ...x, monthly_amount: Number(x.monthly_amount) })));
      setTransactions(t);
      setStatus('synced');
    } catch {
      setStatus('error');
    } finally {
      running.current = false;
      setLoaded(true);
    }
  }, [userId, loadCardStats]);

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
  const statsTimer = useRef<number>();
  const scheduleStats = useCallback(() => {
    window.clearTimeout(statsTimer.current);
    statsTimer.current = window.setTimeout(() => loadCardStats(), 1500);
  }, [loadCardStats]);
  useEffect(() => {
    if (!household) return;
    const ch = supabase
      .channel(`tx-${household.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transactions', filter: `household_id=eq.${household.id}` },
        (payload) => {
          scheduleStats();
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cards', filter: `household_id=eq.${household.id}` }, () => reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'recurring_rules', filter: `household_id=eq.${household.id}` }, () => reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories', filter: `household_id=eq.${household.id}` }, () => reload())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'base_rates' }, () => reload())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [household, reload, scheduleStats]);

  const removeTx = useCallback((id: string) => {
    setTransactions((prev) => prev.map((t) => (t.refund_of === id ? { ...t, refund_of: null } : t)).filter((t) => t.id !== id));
    setLoanTxAll((prev) => prev.filter((t) => t.id !== id));
    scheduleStats();
  }, [scheduleStats]);

  const shared = useMemo(() => transactions.filter((t) => !t.private), [transactions]);
  const privateTx = useMemo(() => transactions.filter((t) => t.private && t.owner_user_id === userId), [transactions, userId]);
  // 대출 상환 기록: 13개월 안은 실시간 목록을, 그 밖은 처음 불러온 전체 목록을 쓴다
  const loanTx = useMemo(() => {
    const live = transactions.filter((t) => t.loan_id && t.kind === 'repayment');
    const ids = new Set(transactions.map((t) => t.id));
    const oldest = transactions.length ? transactions[transactions.length - 1].occurred_at : '9999';
    return [...live, ...loanTxAll.filter((t) => !ids.has(t.id) && t.occurred_at < oldest)];
  }, [transactions, loanTxAll]);
  return {
    household,
    members,
    transactions: shared,
    privateTx,
    budgets,
    cards,
    recurring,
    categoryMaps,
    categories,
    cardUsage,
    cardBills,
    loans,
    overrides,
    prepayments,
    loanBalances,
    loanTx,
    baseRates,
    status,
    loaded,
    userId,
    reload,
    removeTx,
  };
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

/** 카테고리를 고치면 같은 가맹점(받는 사람)은 다음부터 그 분류·종류로 들어오게 학습 */
export async function learnMerchant(
  householdId: string,
  merchant: string,
  major: string,
  minor: string | null,
  fixed: boolean,
  kind?: 'expense' | 'income' | 'transfer' | null,
) {
  if (!merchant.trim()) return;
  await supabase
    .from('merchant_rules')
    .upsert({ household_id: householdId, merchant: merchant.trim(), major, minor, fixed, kind: kind ?? null });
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

/** 은행 앱에서 본 실제 남은 원금 */
export async function saveLoanBalance(loanId: string, asOf: string, balance: number, memo?: string) {
  const { error } = await supabase.from('loan_balances').upsert({ loan_id: loanId, as_of: asOf, balance, memo: memo ?? null });
  if (error) throw error;
}

export async function deleteLoanBalance(loanId: string, asOf: string) {
  const { error } = await supabase.from('loan_balances').delete().eq('loan_id', loanId).eq('as_of', asOf);
  if (error) throw error;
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
  p: {
    date: string;
    principal: number;
    interest: number;
    owner: string | null;
    existingTxId?: string;
    /** 기존 내역의 시각·가맹점 글자는 그대로 두고 대출만 연결 */
    keepOriginal?: boolean;
  },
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
  const { occurred_at: _o, merchant: _m, ...linkOnly } = row;
  const { error } = p.existingTxId
    ? await supabase.from('transactions').update(p.keepOriginal ? linkOnly : row).eq('id', p.existingTxId)
    : await supabase.from('transactions').insert({ ...row, source: 'manual' });
  if (error) throw error;
}

/** 기준금리 지금 새로고침 (rates-sync 함수 호출) */
/** 공자기금 융자계정 변동금리 새 분기 값 입력 (재정경제부 분기 공지 보고) */
export async function addPubfundRate(quarterStart: string, rate: number) {
  const { error } = await supabase.rpc('add_pubfund_rate', { p_quarter_start: quarterStart, p_rate: rate });
  if (error) throw error;
}

export async function refreshRates() {
  const { error } = await supabase.functions.invoke('rates-sync', { body: {} });
  if (error) throw error;
}

// ---------- 카드 ----------

export type CardInput = Omit<Card, 'id' | 'household_id'>;

export async function saveCard(householdId: string, input: CardInput, id?: string) {
  const row = { ...input, household_id: householdId };
  const { error } = id ? await supabase.from('cards').update(row).eq('id', id) : await supabase.from('cards').insert(row);
  if (error) throw error;
}

export async function deleteCard(id: string) {
  const { error } = await supabase.from('cards').delete().eq('id', id);
  if (error) throw error;
}

// ---------- 반복 거래 ----------

export type RecurringInput = Omit<RecurringRule, 'id' | 'household_id' | 'last_generated'>;

export async function saveRecurring(householdId: string, input: RecurringInput, id?: string) {
  const row = { ...input, household_id: householdId };
  const { error } = id
    ? await supabase.from('recurring_rules').update(row).eq('id', id)
    : await supabase.from('recurring_rules').insert(row);
  if (error) throw error;
  await supabase.rpc('generate_recurring', { p_household: householdId });
}

export async function deleteRecurring(id: string) {
  const { error } = await supabase.from('recurring_rules').delete().eq('id', id);
  if (error) throw error;
}

// ---------- 분류 ----------

/** 가족 분류를 앱 전체 분류 목록(groupOf, colorOf …)에 반영 */
export function applyCategories(rows: Category[]) {
  const build = (kind: 'expense' | 'income'): CategoryGroup[] => {
    let extra = 0;
    return rows
      .filter((c) => c.kind === kind && c.minor === '')
      .map((c) => ({
        major: c.major,
        color: c.color || EXTRA_COLORS[extra++ % EXTRA_COLORS.length],
        fixed: c.fixed,
        regular: c.regular,
        system: c.system,
        items: rows.filter((x) => x.kind === kind && x.major === c.major && x.minor !== '').map((x) => x.minor),
      }));
  };
  setCategoryGroups(build('expense'), build('income'));
}

/** 대분류(minor 없음) 또는 소분류 추가 */
export async function addCategory(householdId: string, kind: 'expense' | 'income', major: string, minor = '', color?: string | null) {
  major = major.trim();
  minor = minor.trim();
  if (!major) throw new Error('이름을 입력해 주세요');
  const { error } = await supabase
    .from('categories')
    .insert({ household_id: householdId, kind, major, minor, color: color ?? null, sort: minor ? 600 : 500 });
  if (error) throw new Error(error.code === '23505' ? '이미 있는 이름이에요' : error.message);
}

/** 이름 바꾸기 — 내역·예산·규칙까지 함께 바뀐다. 같은 이름이 있으면 합쳐진다 */
export async function renameCategory(
  householdId: string,
  kind: 'expense' | 'income',
  major: string,
  minor: string,
  newMajor: string,
  newMinor: string,
): Promise<number> {
  const { data, error } = await supabase.rpc('rename_category', {
    p_household: householdId,
    p_kind: kind,
    p_major: major,
    p_minor: minor,
    p_new_major: newMajor,
    p_new_minor: newMinor,
  });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/** 삭제 — 대분류는 내역을 미분류(수입은 기타수입)로, 소분류는 대분류만 남긴다 */
export async function deleteCategory(householdId: string, kind: 'expense' | 'income', major: string, minor: string): Promise<number> {
  const { data, error } = await supabase.rpc('delete_category', { p_household: householdId, p_kind: kind, p_major: major, p_minor: minor });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/** 색·고정비 같은 설정 */
export async function updateCategory(id: string, patch: Partial<Pick<Category, 'color' | 'fixed' | 'regular' | 'sort'>>) {
  const { error } = await supabase.from('categories').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

// ---------- 뱅크샐러드 분류 연결표 ----------

/** 연결을 저장하고, 이미 들어온 내역 중 아직 미분류인 것도 바꾼다 */
export async function saveCategoryMap(householdId: string, bsCategory: string, major: string, minor: string | null) {
  const { error } = await supabase
    .from('category_maps')
    .upsert({ household_id: householdId, bs_category: bsCategory, bs_minor: '', major, minor });
  if (error) throw error;
  await supabase
    .from('transactions')
    .update({ major, minor })
    .eq('household_id', householdId)
    .eq('bs_category', bsCategory)
    .eq('kind', 'expense')
    .eq('major', '미분류');
}

export async function deleteCategoryMap(householdId: string, bsCategory: string) {
  await supabase.from('category_maps').delete().eq('household_id', householdId).eq('bs_category', bsCategory).eq('bs_minor', '');
}

// ---------- 환불 ----------

export async function addRefund(original: Transaction, amount: number, date: string, memo?: string) {
  const { error } = await supabase.from('transactions').insert({
    household_id: original.household_id,
    owner_user_id: original.owner_user_id,
    occurred_at: new Date(`${date}T12:00:00`).toISOString(),
    kind: 'refund',
    amount,
    major: original.major,
    minor: original.minor,
    merchant: original.merchant,
    method: original.method,
    card_id: original.card_id ?? null,
    private: !!original.private,
    business: !!original.business,
    refund_of: original.id,
    tags: original.tags ?? [],
    memo: memo ?? null,
    scope: 'shared',
    source: 'manual',
  });
  if (error) throw error;
}

// ---------- 가족·내 설정 ----------

export async function updateHousehold(id: string, patch: Partial<Household>) {
  const { error } = await supabase.from('households').update(patch).eq('id', id);
  if (error) throw error;
}

export async function updateMySalary(householdId: string, userId: string, salary: number | null) {
  const { error } = await supabase
    .from('household_members')
    .update({ annual_salary: salary })
    .eq('household_id', householdId)
    .eq('user_id', userId);
  if (error) throw error;
}

/** 기간 내역 전체 (내보내기·1년 결산용). 상대의 숨김 거래는 서버가 주지 않는다 */
export async function fetchRange(householdId: string, fromIso: string, toIso: string): Promise<Transaction[]> {
  const out: Transaction[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('household_id', householdId)
      .gte('occurred_at', fromIso)
      .lt('occurred_at', toIso)
      .order('occurred_at')
      .range(from, from + 999);
    if (error) throw error;
    out.push(...((data ?? []) as Transaction[]).map(normalizeTx));
    if (!data || data.length < 1000) break;
  }
  return out;
}
