// 개발용 데모 데이터: http://localhost:5173/?demo
// 로그인·Supabase 없이 화면을 확인할 때만 쓴다. 운영 빌드에서는 쓰지 않는다.
import { LedgerState } from './data';
import { BaseRate, Budget, Card, CardBill, CardUsage, Category, Loan, Member, RecurringRule, Transaction } from './types';
import { EXPENSE_GROUPS, INCOME_GROUPS } from '../supabase/functions/_shared/categories.ts';
import { cardOf, firstBillMonth } from './lib/cards';
import { monthKey, shiftMonth, txMonth } from './utils';

const HID = 'demo';
const A = 'user-a';
const B = 'user-b';

const members: Member[] = [
  { household_id: HID, user_id: A, display_name: '아내', color: '#C45A3A' },
  { household_id: HID, user_id: B, display_name: '남편', color: '#5C7A6E', annual_salary: 62_000_000 },
];

function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

function build(): Transaction[] {
  const r = rng(42);
  const out: Transaction[] = [];
  const now = new Date();
  let n = 0;
  const add = (d: Date, t: Partial<Transaction>) => {
    const owner = t.owner_user_id !== undefined ? t.owner_user_id : r() < 0.5 ? A : B;
    out.push({
      id: `t${n++}`,
      household_id: HID,
      occurred_at: d.toISOString(),
      kind: 'expense',
      amount: 0,
      major: '미분류',
      minor: null,
      merchant: '',
      method: owner === A ? '삼성카드' : '신한카드',
      memo: null,
      scope: 'shared',
      fixed: false,
      source: 'notification',
      raw: null,
      dedupe_key: null,
      created_at: d.toISOString(),
      tags: [],
      ...t,
      owner_user_id: owner,
    } as Transaction);
  };

  const variable: [string, string, string, number, number][] = [
    ['스타벅스', '카페/간식', '커피/음료', 5600, 0.5],
    ['메가커피', '카페/간식', '커피/음료', 2500, 0.3],
    ['배달의민족', '식비', '배달', 28000, 0.35],
    ['이마트', '식비', '식재료(오프라인)', 85000, 0.12],
    ['컬리', '식비', '식재료(오프라인)', 46000, 0.1],
    ['김밥천국', '식비', '외식', 12000, 0.15],
    ['쿠팡', '쇼핑', '온라인쇼핑', 32000, 0.25],
    ['GS25', '식비', '간식', 4800, 0.3],
    ['카카오T', '교통', '택시', 13000, 0.12],
    ['SK에너지', '자동차', '주유', 70000, 0.06],
    ['다이소', '생활', '다이소', 9000, 0.08],
    ['올리브영', '미용', '미용실', 27000, 0.06],
    ['CGV', '문화/여가', '영화/공연', 30000, 0.03],
    ['약국', '의료/건강', '약국', 8500, 0.05],
  ];

  for (let mo = 3; mo >= 0; mo--) {
    const y = now.getFullYear();
    const m = now.getMonth() - mo;
    const days = mo === 0 ? now.getDate() : new Date(y, m + 1, 0).getDate();
    // 수입
    add(new Date(y, m, 10, 9, 0), { kind: 'income', amount: 3_400_000, major: '급여', minor: '남편 급여', merchant: '회사 급여', owner_user_id: B, method: '신한은행' });
    if (mo !== 0 || now.getDate() >= 25)
      add(new Date(y, m, 25, 9, 0), { kind: 'income', amount: 2_600_000, major: '급여', minor: '아내 급여', merchant: '회사 급여', owner_user_id: A, method: '국민은행' });
    // 수당·성과급
    add(new Date(y, m, 25, 10, 0), { kind: 'income', amount: 1_000_000, major: '수당', minor: '부모급여', merchant: '부모급여', owner_user_id: A, method: '국민은행' });
    if (mo === 1) add(new Date(y, m, 15, 9, 0), { kind: 'income', amount: 2_000_000, major: '성과급·상여', minor: '성과급', merchant: '회사 성과급', owner_user_id: B, method: '신한은행' });
    // 용돈 지급 (반복 거래)
    add(new Date(y, m, 1, 9, 0), { amount: 500_000, merchant: '아내 용돈', major: '용돈', minor: '아내', owner_user_id: A, fixed: true, recurring_id: 'rec-a', source: 'manual' });
    add(new Date(y, m, 1, 9, 0), { amount: 500_000, merchant: '남편 용돈', major: '용돈', minor: '남편', owner_user_id: B, fixed: true, recurring_id: 'rec-b', source: 'manual' });
    // 아내 용돈 지출 (숨김 — 아내 폰에서만 보임)
    for (const [d, merchant, major, amount] of [[3, '네일샵', '생활', 55_000], [9, '친구 모임', '식비', 42_000], [11, '교보문고', '교육/학습', 18_000]] as [number, string, string, number][])
      if (d <= days) add(new Date(y, m, d, 19, 0), { amount, merchant, major, owner_user_id: A, private: true, method: '카카오뱅크' });
    // 사업 (아내)
    for (const [d, amt] of [[3, 1_850_000], [11, 2_400_000], [19, 1_300_000], [27, 2_100_000]] as [number, number][])
      if (d <= days) add(new Date(y, m, d, 14, 0), { kind: 'income', business: true, amount: amt, major: '매출', merchant: '스마트스토어 정산', owner_user_id: A, method: '기업은행' });
    for (const [d, merchant, amt] of [[6, '원자재 구매', 1_900_000], [20, '택배비', 380_000]] as [number, string, number][])
      if (d <= days) add(new Date(y, m, d, 15, 0), { business: true, amount: amt, major: '사업지출', merchant, owner_user_id: A, method: '기업은행' });
    // 고정비
    const fixed: [number, string, string, string, number][] = [
      [1, '아파트관리비', '주거/통신', '관리비', 320000],
      [5, 'SK텔레콤', '주거/통신', '휴대폰', 89000],
      [12, '삼성화재', '금융', '보험', 210000],
      [15, '넷플릭스', '문화/여가', '구독', 17000],
      [15, '쿠팡와우', '문화/여가', '구독', 7890],
      [21, '유튜브 프리미엄', '문화/여가', '구독', 14900],
    ];
    // 주담대: 지난달은 알림으로 들어와 지출로 잡힌 상태(정리 대상), 그 전은 상환으로 기록된 상태
    if (20 <= days && mo === 1)
      add(new Date(y, m, 20, 8, 40), { amount: 1_540_000, merchant: '신한은행 대출', major: '금융', minor: '이자/대출', fixed: true });
    else if (20 <= days)
      add(new Date(y, m, 20, 8, 40), {
        kind: 'repayment', amount: 1_540_000, merchant: '신한은행', major: '대출상환', minor: '주택담보대출', fixed: true,
        loan_id: 'loan-1', principal_part: 437_000, interest_part: 1_103_000,
      });
    for (const [d, merchant, major, minor, amount] of fixed) {
      if (d <= days) add(new Date(y, m, d, 8, 30), { amount, merchant, major, minor, fixed: true });
    }
    // 변동비
    for (let d = 1; d <= days; d++) {
      for (const [merchant, major, minor, base, p] of variable) {
        // 이번 달은 배달·카페를 더 많이 쓰는 걸로
        const boost = mo === 0 && (major === '카페/간식' || minor === '배달') ? 1.6 : 1;
        if (r() < p * boost) {
          const amount = Math.round((base * (0.7 + r() * 0.6)) / 100) * 100;
          add(new Date(y, m, d, 8 + Math.floor(r() * 13), Math.floor(r() * 60)), { amount, merchant, major, minor });
        }
      }
    }
  }
  // 할부·환불·태그
  const y = now.getFullYear();
  const mm = now.getMonth();
  if (now.getDate() >= 12) {
    add(new Date(y, mm, 12, 14, 3), { amount: 400_000, merchant: '트레이더스', major: '식비', minor: '식재료(오프라인)', owner_user_id: A, installment_months: 3 });
  }
  add(new Date(y, mm - 1, 3, 20, 0), { amount: 1_200_000, merchant: 'LG전자', major: '쇼핑', minor: '가구/가전/홈데코', owner_user_id: B, installment_months: 6 });
  const orig = out.find((t) => t.merchant === '쿠팡' && txMonth(t.occurred_at) === monthKey());
  if (orig) add(new Date(new Date(orig.occurred_at).getTime() + 86400_000), { kind: 'refund', amount: Math.round(orig.amount / 2 / 100) * 100, merchant: '쿠팡', major: orig.major, minor: orig.minor, owner_user_id: orig.owner_user_id, refund_of: orig.id });
  for (const [d, merchant, major, minor, amount] of [[14, '제주항공', '여행/숙박', '여행', 320_000], [15, '제주 펜션', '여행/숙박', '숙박', 450_000], [15, '흑돼지 식당', '식비', '외식', 96_000], [16, '렌터카', '교통', null, 120_000]] as [number, string, string, string | null, number][])
    add(new Date(y, mm - 1, d, 12, 0), { amount, merchant, major, minor, owner_user_id: B, tags: ['제주여행'] });
  // 대출 출금 알림이 '대출상환'으로만 들어오고 어느 대출인지 모르는 내역
  if (now.getDate() >= 5)
    add(new Date(y, mm, 5, 6, 30), { kind: 'repayment', amount: 236_000, merchant: '기업은행 대출이자', major: '대출상환', owner_user_id: A, method: '기업은행', fixed: true });
  add(new Date(y, mm - 1, 28, 6, 30), { kind: 'repayment', amount: 412_000, merchant: '대출 원리금 출금', major: '대출상환', owner_user_id: B, method: '국민은행', fixed: true });
  // 카드값 출금 알림 (이체)
  add(new Date(y, mm, 14, 7, 0), { kind: 'transfer', amount: 1_420_000, merchant: '신한카드결제대금', major: '카드대금', owner_user_id: B, method: '신한은행' });
  return out.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
}

const cards: Card[] = [
  { id: 'card-b', household_id: HID, owner_user_id: B, name: '신한 Deep Dream', card_type: 'credit', pay_day: 14, cycle_start_day: 1, cycle_month_offset: 1, performance_target: 300_000, method_aliases: ['신한카드'], allowance_card: false, active: true, memo: null },
  { id: 'card-a', household_id: HID, owner_user_id: A, name: '삼성 taptap O', card_type: 'credit', pay_day: 25, cycle_start_day: 12, cycle_month_offset: 1, performance_target: 500_000, method_aliases: ['삼성카드'], allowance_card: false, active: true, memo: null },
  { id: 'card-a2', household_id: HID, owner_user_id: A, name: '카카오뱅크 체크', card_type: 'check', pay_day: 1, cycle_start_day: 1, cycle_month_offset: 1, performance_target: null, method_aliases: ['카카오뱅크'], allowance_card: true, active: true, memo: null },
];

const recurring: RecurringRule[] = [
  { id: 'rec-a', household_id: HID, owner_user_id: A, name: '아내 용돈', kind: 'expense', amount: 500_000, major: '용돈', minor: '아내', day_of_month: 1, fixed: true, business: false, start_month: '2026-01-01', end_month: null, last_generated: null, active: true },
  { id: 'rec-b', household_id: HID, owner_user_id: B, name: '남편 용돈', kind: 'expense', amount: 500_000, major: '용돈', minor: '남편', day_of_month: 1, fixed: true, business: false, start_month: '2026-01-01', end_month: null, last_generated: null, active: true },
  { id: 'rec-c', household_id: HID, owner_user_id: null, name: '첫째 학원비', kind: 'expense', amount: 280_000, major: '교육/학습', minor: '학원/강의', day_of_month: 25, fixed: true, business: false, start_month: '2026-03-01', end_month: null, last_generated: null, active: true },
];

/** 서버의 card_usage / card_bills 를 데모에서 흉내 */
function demoCardStats(all: Transaction[]) {
  const usage = (from: Date, to: Date): CardUsage[] => {
    const m = new Map<string, number>();
    for (const t of all) {
      if ((t.kind !== 'expense' && t.kind !== 'refund') || t.business) continue;
      const d = new Date(t.occurred_at);
      if (d < from || d >= to) continue;
      const c = cardOf(t, cards);
      if (c) m.set(c.id, (m.get(c.id) ?? 0) + (t.kind === 'refund' ? -t.amount : t.amount));
    }
    return [...m.entries()].map(([card_id, amount]) => ({ card_id, amount }));
  };
  const now = new Date();
  const mk = monthKey(now);
  const start = (k: string) => new Date(`${k}-01T00:00:00`);
  const bills = new Map<string, CardBill>();
  for (const t of all) {
    if ((t.kind !== 'expense' && t.kind !== 'refund') || t.business) continue;
    const c = cardOf(t, cards);
    if (!c || c.card_type !== 'credit') continue;
    const n = Math.max(1, t.installment_months ?? 1);
    const first = firstBillMonth(c, new Date(t.occurred_at));
    const q = Math.floor(t.amount / n);
    for (let i = 0; i < n; i++) {
      const bm = shiftMonth(first, i);
      const key = `${c.id}:${bm}`;
      const b = bills.get(key) ?? { card_id: c.id, bill_month: `${bm}-01`, lump: 0, installment: 0, installment_left: 0 };
      const part = t.kind === 'refund' ? -t.amount : n === 1 ? t.amount : q + (i === 0 ? t.amount - q * n : 0);
      if (n === 1) b.lump += part;
      else b.installment += part;
      bills.set(key, b);
    }
  }
  return {
    cardUsage: {
      thisMonth: usage(start(mk), start(shiftMonth(mk, 1))),
      lastMonth: usage(start(shiftMonth(mk, -1)), start(mk)),
      year: usage(new Date(now.getFullYear(), 0, 1), new Date(now.getFullYear() + 1, 0, 1)),
    },
    cardBills: [...bills.values()],
  };
}

const loans: Loan[] = [
  {
    id: 'loan-1', household_id: HID, owner_user_id: null, name: '주택담보대출', lender: '신한은행',
    principal: 300_000_000, start_date: '2024-03-20', term_months: 360, grace_months: 0, method: 'equal_payment',
    pay_interval_months: 1, pay_day: 20, rate_type: 'variable', fixed_rate: 4.6, fixed_months: null,
    base_index: 'cofix_new', spread: 1.42, reset_months: 6, closed: false, memo: '중도상환수수료 3년 1.2%',
  },
  {
    id: 'loan-2', household_id: HID, owner_user_id: B, name: '사업자 운전자금', lender: '기업은행',
    principal: 50_000_000, start_date: '2025-09-05', term_months: 60, grace_months: 12, method: 'equal_principal',
    pay_interval_months: 3, pay_day: 0, rate_type: 'fixed', fixed_rate: 4.1, fixed_months: null,
    base_index: null, spread: null, reset_months: null, closed: false, memo: null,
  },
  {
    id: 'loan-3', household_id: HID, owner_user_id: A, name: '관광기금 운영자금', lender: '기업은행',
    principal: 100_000_000, start_date: '2025-08-20', term_months: 60, grace_months: 24, method: 'equal_principal',
    pay_interval_months: 3, pay_day: 20, rate_type: 'variable', fixed_rate: null, fixed_months: null,
    base_index: 'pubfund', spread: -1.25, base_floor: 2.25, reset_months: 3, closed: false, memo: '중소기업 1.25%p 우대',
  },
  {
    id: 'loan-4', household_id: HID, owner_user_id: B, name: '사학연금 든든대여', lender: '사학연금공단',
    principal: 30_000_000, start_date: '2025-03-25', term_months: 60, grace_months: 0, method: 'equal_payment',
    pay_interval_months: 1, pay_day: 25, rate_type: 'fixed', fixed_rate: 3.2, fixed_months: null,
    base_index: null, spread: null, reset_months: null, payroll_deduction: true, closed: false, memo: null,
  },
];

const baseRates: BaseRate[] = [
  ['2023-12-15', 3.84], ['2024-03-15', 3.59], ['2024-06-17', 3.56], ['2024-09-19', 3.36],
  ['2024-12-16', 3.35], ['2025-03-17', 3.08], ['2025-06-16', 2.82], ['2025-09-15', 2.52],
  ['2025-12-15', 2.89], ['2026-03-16', 2.82], ['2026-06-15', 2.90], ['2026-09-15', 3.18],
  ['2026-11-16', 3.62],
].map(([d, r]) => ({ index_code: 'cofix_new', effective_date: d as string, ref_period: null, rate: r as number }));
for (const [d, r] of [['2025-07-01', 2.53], ['2025-10-01', 2.6], ['2026-01-01', 2.96], ['2026-04-01', 3.39], ['2026-07-01', 3.8], ['2026-10-01', 4.08]] as [string, number][])
  baseRates.push({ index_code: 'pubfund', effective_date: d, ref_period: null, rate: r });

const budgets: Budget[] = [
  { household_id: HID, major: '식비', monthly_amount: 900_000 },
  { household_id: HID, major: '카페/간식', monthly_amount: 100_000 },
  { household_id: HID, major: '쇼핑', monthly_amount: 300_000 },
];

function demoCategories(): Category[] {
  const out: Category[] = [];
  let sort = 0;
  for (const [kind, groups] of [['expense', EXPENSE_GROUPS], ['income', INCOME_GROUPS]] as const)
    for (const g of groups) {
      const base = { household_id: HID, kind, fixed: false, regular: false, system: false, color: null as string | null };
      out.push({ ...base, id: `c-${kind}-${g.major}`, major: g.major, minor: '', color: g.color, fixed: !!g.fixed, regular: !!g.regular, system: !!g.system, sort: sort++ });
      for (const m of g.items) out.push({ ...base, id: `c-${kind}-${g.major}-${m}`, major: g.major, minor: m, sort: sort++ });
    }
  return out;
}

export function demoLedger(): LedgerState {
  const all = build();
  return {
    household: { id: HID, name: '구씨네', invite_code: 'GU2026', monthly_income_target: null, business_tax_rate: 10, business_keywords: ['기업은행'] },
    members,
    transactions: all.filter((t) => !t.private),
    privateTx: all.filter((t) => t.private && t.owner_user_id === A),
    budgets,
    cards,
    recurring,
    categoryMaps: [],
    categories: demoCategories(),
    ...demoCardStats(all),
    loans,
    overrides: [],
    prepayments: [],
    loanBalances: [
      { loan_id: 'loan-1', as_of: '2026-11-21', balance: 291_350_000, memo: null },
    ],
    loanTx: all.filter((t) => t.loan_id),
    baseRates,
    status: 'synced',
    loaded: true,
    userId: A,
    reload: async () => {},
    removeTx: () => {},
  };
}
