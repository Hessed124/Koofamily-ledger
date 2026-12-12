// 개발용 데모 데이터: http://localhost:5173/?demo
// 로그인·Supabase 없이 화면을 확인할 때만 쓴다. 운영 빌드에서는 쓰지 않는다.
import { LedgerState } from './data';
import { Budget, Member, Transaction } from './types';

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
      [20, '주택담보대출 이자', '보험·금융', '대출이자', 650000],
      [21, '유튜브 프리미엄', '구독', '음악', 14900],
    ];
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
    status: 'synced',
    loaded: true,
    userId: A,
    reload: async () => {},
  };
}
