// 개발용 데모 데이터: http://localhost:5173/?demo
// 로그인·Supabase 없이 화면을 확인할 때만 쓴다. 운영 빌드에서는 쓰지 않는다.
import { LedgerState } from './data';
import { BaseRate, Budget, Loan, Member, Transaction } from './types';

const HID = 'demo';
const A = 'user-a';
const B = 'user-b';

const members: Member[] = [
  { household_id: HID, user_id: A, display_name: '아내', color: '#C45A3A' },
  { household_id: HID, user_id: B, display_name: '남편', color: '#5C7A6E' },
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
  const add = (d: Date, t: Partial<Transaction>) =>
    out.push({
      id: `t${n++}`,
      household_id: HID,
      owner_user_id: r() < 0.5 ? A : B,
      occurred_at: d.toISOString(),
      kind: 'expense',
      amount: 0,
      major: '미분류',
      minor: null,
      merchant: '',
      method: '신한카드',
      memo: null,
      scope: 'shared',
      fixed: false,
      source: 'notification',
      raw: null,
      dedupe_key: null,
      created_at: d.toISOString(),
      ...t,
    });

  const variable: [string, string, string, number, number][] = [
    ['스타벅스', '카페', '커피', 5600, 0.5],
    ['메가커피', '카페', '커피', 2500, 0.3],
    ['배달의민족', '식비', '배달', 28000, 0.35],
    ['이마트', '식비', '장보기', 85000, 0.12],
    ['컬리', '식비', '장보기', 46000, 0.1],
    ['김밥천국', '식비', '외식', 12000, 0.15],
    ['쿠팡', '쇼핑', '온라인', 32000, 0.25],
    ['GS25', '식비', '간식', 4800, 0.3],
    ['카카오T', '교통', '택시', 13000, 0.12],
    ['SK에너지', '교통', '주유', 70000, 0.06],
    ['다이소', '생활', '다이소', 9000, 0.08],
    ['올리브영', '생활', '미용', 27000, 0.06],
    ['CGV', '여가·여행', '문화·공연', 30000, 0.03],
    ['약국', '의료·건강', '약국', 8500, 0.05],
  ];

  for (let mo = 3; mo >= 0; mo--) {
    const y = now.getFullYear();
    const m = now.getMonth() - mo;
    const days = mo === 0 ? now.getDate() : new Date(y, m + 1, 0).getDate();
    // 수입
    add(new Date(y, m, 10, 9, 0), { kind: 'income', amount: 3_400_000, major: '급여', minor: '남편 급여', merchant: '회사 급여', owner_user_id: B, method: '신한은행' });
    if (mo !== 0 || now.getDate() >= 25)
      add(new Date(y, m, 25, 9, 0), { kind: 'income', amount: 2_600_000, major: '급여', minor: '아내 급여', merchant: '회사 급여', owner_user_id: A, method: '국민은행' });
    // 고정비
    const fixed: [number, string, string, string, number][] = [
      [1, '아파트관리비', '주거·통신', '월세·관리비', 320000],
      [5, 'SK텔레콤', '주거·통신', '통신비', 89000],
      [12, '삼성화재', '보험·금융', '보험료', 210000],
      [15, '넷플릭스', '구독', 'OTT', 17000],
      [15, '쿠팡와우', '구독', '멤버십', 7890],
      [21, '유튜브 프리미엄', '구독', '음악', 14900],
    ];
    // 주담대: 지난달은 알림으로 들어와 지출로 잡힌 상태(정리 대상), 그 전은 상환으로 기록된 상태
    if (20 <= days && mo === 1)
      add(new Date(y, m, 20, 8, 40), { amount: 1_540_000, merchant: '신한은행 대출', major: '보험·금융', minor: '대출이자', fixed: true });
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
        const boost = mo === 0 && (major === '카페' || minor === '배달') ? 1.6 : 1;
        if (r() < p * boost) {
          const amount = Math.round((base * (0.7 + r() * 0.6)) / 100) * 100;
          add(new Date(y, m, d, 8 + Math.floor(r() * 13), Math.floor(r() * 60)), { amount, merchant, major, minor });
        }
      }
    }
  }
  return out.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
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
];

const baseRates: BaseRate[] = [
  ['2023-12-15', 3.84], ['2024-03-15', 3.59], ['2024-06-17', 3.56], ['2024-09-19', 3.36],
  ['2024-12-16', 3.35], ['2025-03-17', 3.08], ['2025-06-16', 2.82], ['2025-09-15', 2.52],
  ['2025-12-15', 2.89], ['2026-03-16', 2.82], ['2026-06-15', 2.90], ['2026-09-15', 3.18],
  ['2026-11-16', 3.62],
].map(([d, r]) => ({ index_code: 'cofix_new', effective_date: d as string, ref_period: null, rate: r as number }));

const budgets: Budget[] = [
  { household_id: HID, major: '식비', monthly_amount: 900_000 },
  { household_id: HID, major: '카페', monthly_amount: 100_000 },
  { household_id: HID, major: '쇼핑', monthly_amount: 300_000 },
];

export function demoLedger(): LedgerState {
  return {
    household: { id: HID, name: '구씨네', invite_code: 'GU2026', monthly_income_target: null },
    members,
    transactions: build(),
    budgets,
    loans,
    overrides: [],
    prepayments: [],
    baseRates,
    status: 'synced',
    loaded: true,
    userId: A,
    reload: async () => {},
  };
}
