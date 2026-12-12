// 월간 분석과 피드백. "돈이 어디로 흘렀나"를 보여주고 줄일 곳을 짚어준다.
import { EXPENSE_GROUPS, groupOf } from '../supabase/functions/_shared/categories.ts';
import { Budget, Loan, Member, Transaction } from './types';
import type { LoanStatus } from './lib/loanStatus';
import { MonthKey, daysInMonth, formatMan, shiftMonth, txMonth } from './utils';

export interface BusinessSummary {
  revenue: number;
  expense: number;
  /** 순이익 = 매출 − 사업지출 */
  net: number;
  /** 세금용으로 떼어둘 돈 (매출 × 비율) */
  tax: number;
  /** 가정 수입으로 들어가는 돈 = 순이익 − 세금 (0 이상) */
  toHousehold: number;
  count: number;
}

export interface MonthSummary {
  month: MonthKey;
  /** 가정 수입 (사업은 순이익만) */
  income: number;
  incomeRegular: number;
  incomeIrregular: number;
  byIncome: Map<string, number>;
  /** 지출 (환불 뺀 값, 사업·숨김 제외) */
  expense: number;
  refund: number;
  fixed: number;
  variable: number;
  /** 대출 상환 (지출 아님) */
  repayment: number;
  repayPrincipal: number;
  repayInterest: number;
  /** 남은 돈 = 수입 − 지출 − 대출 상환 */
  net: number;
  byMajor: Map<string, number>;
  /** 대분류별 변동비(고정비 제외) */
  byMajorVariable: Map<string, number>;
  byMember: Map<string, number>;
  byMerchant: Map<string, { amount: number; count: number; major: string }>;
  count: number;
  business: BusinessSummary;
}

/** 사업 매출 중 세금으로 떼어둘 비율(%) — 가족 설정에서 바뀐다 */
let TAX_RATE = 10;
export function setBusinessTaxRate(rate: number | undefined) {
  if (rate != null && Number.isFinite(Number(rate))) TAX_RATE = Number(rate);
}

export function summarize(txs: Transaction[], month: MonthKey, taxRate = TAX_RATE): MonthSummary {
  const s: MonthSummary = {
    month,
    income: 0,
    incomeRegular: 0,
    incomeIrregular: 0,
    byIncome: new Map(),
    expense: 0,
    refund: 0,
    fixed: 0,
    variable: 0,
    repayment: 0,
    repayPrincipal: 0,
    repayInterest: 0,
    net: 0,
    byMajor: new Map(),
    byMajorVariable: new Map(),
    byMember: new Map(),
    byMerchant: new Map(),
    count: 0,
    business: { revenue: 0, expense: 0, net: 0, tax: 0, toHousehold: 0, count: 0 },
  };
  const addIncome = (major: string, v: number) => {
    s.income += v;
    s.byIncome.set(major, (s.byIncome.get(major) ?? 0) + v);
    if (groupOf(major, 'income').regular) s.incomeRegular += v;
    else s.incomeIrregular += v;
  };
  for (const t of txs) {
    if (t.private) continue;
    if (txMonth(t.occurred_at) !== month) continue;
    if (t.business) {
      const b = s.business;
      if (t.kind === 'income') b.revenue += t.amount;
      else if (t.kind === 'expense') b.expense += t.amount;
      else if (t.kind === 'refund') b.expense -= t.amount;
      else continue;
      b.count++;
      continue;
    }
    if (t.kind === 'income') {
      addIncome(t.major, t.amount);
    } else if (t.kind === 'repayment') {
      s.repayment += t.amount;
      const interest = t.interest_part ?? 0;
      s.repayInterest += interest;
      s.repayPrincipal += t.principal_part ?? t.amount - interest;
    } else if (t.kind === 'expense' || t.kind === 'refund') {
      const v = t.kind === 'refund' ? -t.amount : t.amount;
      if (t.kind === 'expense') s.count++;
      else s.refund += t.amount;
      s.expense += v;
      if (t.fixed) s.fixed += v;
      else {
        s.variable += v;
        s.byMajorVariable.set(t.major, (s.byMajorVariable.get(t.major) ?? 0) + v);
      }
      s.byMajor.set(t.major, (s.byMajor.get(t.major) ?? 0) + v);
      const owner = t.owner_user_id ?? 'unknown';
      s.byMember.set(owner, (s.byMember.get(owner) ?? 0) + v);
      const key = t.merchant || '(가맹점 없음)';
      const cur = s.byMerchant.get(key) ?? { amount: 0, count: 0, major: t.major };
      cur.amount += v;
      if (t.kind === 'expense') cur.count++;
      s.byMerchant.set(key, cur);
    }
  }
  const b = s.business;
  b.net = b.revenue - b.expense;
  b.tax = Math.round((b.revenue * taxRate) / 100);
  b.toHousehold = Math.max(0, b.net - b.tax);
  if (b.toHousehold > 0) addIncome('사업소득', b.toHousehold);
  s.net = s.income - s.expense - s.repayment;
  return s;
}

export function sortedEntries(m: Map<string, number>): [string, number][] {
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export type InsightTone = 'warn' | 'good' | 'info' | 'tip';

export interface Insight {
  tone: InsightTone;
  title: string;
  body: string;
  /** 한 달에 아낄 수 있는 추정액 */
  saving?: number;
}

/** 직전 3개월 평균 (데이터 있는 달만) */
function avgPrev(txs: Transaction[], month: MonthKey, pick: (s: MonthSummary) => number): number | null {
  const vals: number[] = [];
  for (let i = 1; i <= 3; i++) {
    const s = summarize(txs, shiftMonth(month, -i));
    if (s.count > 0) vals.push(pick(s));
  }
  if (vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export function buildInsights(
  txs: Transaction[],
  month: MonthKey,
  budgets: Budget[],
  members: Member[],
  today: Date = new Date(),
  loans?: { loan: Loan; s: LoanStatus }[],
): Insight[] {
  const out: Insight[] = [];
  const cur = summarize(txs, month);
  if (cur.count === 0 && cur.income === 0) return out;

  const isCurrent = month === `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const dim = daysInMonth(month);
  const elapsed = isCurrent ? Math.max(1, today.getDate()) : dim;
  const progress = elapsed / dim;

  // 1) 월말 예상 지출 (진행 중인 달)
  if (isCurrent && elapsed < dim) {
    const projected = cur.fixed + (cur.variable / elapsed) * dim;
    const prevAvg = avgPrev(txs, month, (s) => s.expense);
    out.push({
      tone: prevAvg && projected > prevAvg * 1.1 ? 'warn' : 'info',
      title: `이 속도면 월말 지출 약 ${formatMan(projected)}원`,
      body: prevAvg
        ? `최근 3개월 평균은 ${formatMan(prevAvg)}원이에요. ${
            projected > prevAvg ? `${formatMan(projected - prevAvg)}원 더 쓰는 흐름이에요.` : '평소보다 덜 쓰는 중이에요. 👍'
          }`
        : `${elapsed}일 동안 변동지출 ${formatMan(cur.variable)}원을 썼어요.`,
    });
  }

  // 2) 카테고리별 급증 — 평소 대비
  for (const [major, amount] of sortedEntries(cur.byMajor)) {
    if (major === '미분류') continue;
    const prev = avgPrev(txs, month, (s) => s.byMajor.get(major) ?? 0);
    if (!prev || prev < 30_000) continue;
    // 진행 중인 달은 변동비만 월 환산 (고정비는 이미 한 번 나간 금액 그대로)
    if (isCurrent && (elapsed < 7 || groupOf(major).fixed)) continue;
    const varPart = cur.byMajorVariable.get(major) ?? 0;
    const comparable = isCurrent ? amount - varPart + varPart / progress : amount;
    const ratio = comparable / prev;
    if (ratio >= 1.3 && comparable - prev >= 50_000) {
      out.push({
        tone: 'warn',
        title: `${major} ${Math.round((ratio - 1) * 100)}% 증가`,
        body: `평소 한 달 ${formatMan(prev)}원인데 이번 달은 ${isCurrent ? '이 속도면 ' : ''}${formatMan(comparable)}원이에요.`,
        saving: Math.round(comparable - prev),
      });
    } else if (ratio <= 0.7 && prev - comparable >= 50_000) {
      out.push({
        tone: 'good',
        title: `${major} ${Math.round((1 - ratio) * 100)}% 줄었어요`,
        body: `평소 ${formatMan(prev)}원 → 이번 달 ${formatMan(comparable)}원. 잘하고 있어요!`,
      });
    }
  }

  // 3) 예산 초과/임박
  for (const b of budgets) {
    const spent = cur.byMajor.get(b.major) ?? 0;
    const pct = spent / b.monthly_amount;
    if (pct >= 1) {
      out.push({
        tone: 'warn',
        title: `${b.major} 예산 초과`,
        body: `예산 ${formatMan(b.monthly_amount)}원 중 ${formatMan(spent)}원 사용 (${Math.round(pct * 100)}%).`,
        saving: spent - b.monthly_amount,
      });
    } else if (isCurrent && pct > progress + 0.15 && pct >= 0.6) {
      out.push({
        tone: 'warn',
        title: `${b.major} 예산 ${Math.round(pct * 100)}% 사용`,
        body: `한 달의 ${Math.round(progress * 100)}%가 지났는데 예산은 ${Math.round(pct * 100)}%를 썼어요. 남은 ${formatMan(
          b.monthly_amount - spent,
        )}원으로 ${dim - elapsed}일을 버텨야 해요.`,
      });
    }
  }

  // 4) 자주 가는 곳 — 작은 지출이 쌓이는 곳
  const frequent = [...cur.byMerchant.entries()]
    .filter(([, v]) => v.count >= 5 && v.amount / v.count < 20_000)
    .sort((a, b) => b[1].amount - a[1].amount)
    .slice(0, 2);
  for (const [name, v] of frequent) {
    out.push({
      tone: 'tip',
      title: `${name} ${v.count}번 · ${formatMan(v.amount)}원`,
      body: `한 번에 ${formatMan(Math.round(v.amount / v.count))}원씩이지만 쌓이면 커요. 절반만 줄여도 한 달 ${formatMan(
        Math.round(v.amount / 2),
      )}원이에요.`,
      saving: Math.round(v.amount / 2),
    });
  }

  // 5) 배달·외식 비중
  const food = cur.byMajor.get('식비') ?? 0;
  if (food > 0) {
    const delivery = txs
      .filter((t) => t.kind === 'expense' && !t.business && txMonth(t.occurred_at) === month && t.minor === '배달')
      .reduce((a, t) => a + t.amount, 0);
    if (delivery / food >= 0.35 && delivery >= 100_000) {
      out.push({
        tone: 'tip',
        title: `식비의 ${Math.round((delivery / food) * 100)}%가 배달`,
        body: `배달 ${formatMan(delivery)}원. 주 1~2회만 장보기로 바꿔도 배달비·최소주문금액이 크게 줄어요.`,
        saving: Math.round(delivery * 0.3),
      });
    }
  }

  // 6) 구독 점검 — 매달 같은 금액이 빠져나가는 가맹점
  const subs = detectSubscriptions(txs, month);
  if (subs.length > 0) {
    const total = subs.reduce((a, s) => a + s.amount, 0);
    out.push({
      tone: 'info',
      title: `정기결제 ${subs.length}개 · 매달 ${formatMan(total)}원`,
      body: `${subs
        .slice(0, 5)
        .map((s) => `${s.merchant} ${formatMan(s.amount)}원`)
        .join(', ')}${subs.length > 5 ? ' 외' : ''}. 안 쓰는 게 있는지 한 번 확인해 보세요.`,
    });
  }

  // 7) 고정비 비율 — 정기 수입 기준 (성과급 같은 비정기 수입은 빼고 본다)
  const baseIncome = cur.incomeRegular || cur.income;
  if (baseIncome > 0 && cur.fixed / baseIncome >= 0.5) {
    out.push({
      tone: 'warn',
      title: `고정비가 ${cur.incomeRegular ? '정기 ' : ''}수입의 ${Math.round((cur.fixed / baseIncome) * 100)}%`,
      body: '고정비가 수입의 절반을 넘으면 저축 여력이 거의 없어요. 통신·보험·구독부터 다시 비교해 보세요.',
    });
  }

  // 비정기 수입 안내
  if (cur.incomeIrregular >= 300_000) {
    const parts = sortedEntries(cur.byIncome)
      .filter(([m]) => !groupOf(m, 'income').regular)
      .map(([m, v]) => `${m} ${formatMan(v)}`)
      .join(', ');
    out.push({
      tone: 'tip',
      title: `비정기 수입 ${formatMan(cur.incomeIrregular)}원`,
      body: `${parts}. 생활비로 섞이기 전에 비상금이나 대출 중도상환처럼 쓸 곳을 먼저 정해 두세요.`,
    });
  }

  // 8) 저축률
  if (cur.income > 0 && (!isCurrent || elapsed >= 25)) {
    // 대출 원금 상환은 빚이 줄어드는 것이라 저축과 같이 본다
    const rate = (cur.net + cur.repayPrincipal) / cur.income;
    out.push({
      tone: rate >= 0.2 ? 'good' : rate >= 0 ? 'info' : 'warn',
      title: rate >= 0 ? `저축률 ${Math.round(rate * 100)}%${cur.repayPrincipal ? ' (원금 상환 포함)' : ''}` : `${formatMan(-cur.net)}원 적자`,
      body:
        rate >= 0.2
          ? `수입 ${formatMan(cur.income)}원 중 ${formatMan(cur.net)}원이 남았어요.`
          : rate >= 0
            ? `남은 돈 ${formatMan(cur.net)}원. 목표 저축률 20%까지 ${formatMan(cur.income * 0.2 - cur.net)}원 남았어요.`
            : '쓴 돈이 들어온 돈보다 많아요. 아래 "줄이면 좋은 곳"부터 확인해 주세요.',
    });
  }

  // 대출: 이자 부담, 금리 변동 예고
  if (loans && loans.length) {
    const interestMonth =
      cur.repayInterest ||
      loans.reduce((a, l) => a + (!l.loan.closed && l.s.nextDue?.date.startsWith(month) ? l.s.nextDue.interest : 0), 0);
    if (cur.income > 0 && interestMonth / cur.income >= 0.1) {
      out.push({
        tone: 'warn',
        title: `대출 이자가 수입의 ${Math.round((interestMonth / cur.income) * 100)}%`,
        body: `이번 달 이자 ${formatMan(interestMonth)}원. 금리가 높은 대출부터 중도상환하거나 갈아타기(대환)를 검토해 보세요. 대출 탭에서 중도상환 효과를 계산할 수 있어요.`,
      });
    }
    for (const { loan, s: ls } of loans) {
      const nr = ls.nextReset;
      if (!nr || nr.delta === 0) continue;
      const days = (new Date(nr.date).getTime() - today.getTime()) / 86400_000;
      if (days < 0 || days > 75) continue;
      out.push({
        tone: nr.delta > 0 ? 'warn' : 'good',
        title: `${loan.name} 금리 ${nr.delta > 0 ? '인상' : '인하'} 예정 (${nr.date.slice(5).replace('-', '/')})`,
        body: `${ls.currentRate.toFixed(2)}% → ${nr.rate.toFixed(2)}% 예상 (${nr.baseLabel}).`,
      });
    }
  }

  // 9) 부부 지출 비중 (참고)
  if (members.length >= 2 && cur.expense > 0) {
    const parts = members
      .map((m) => ({ name: m.display_name, v: cur.byMember.get(m.user_id) ?? 0 }))
      .filter((p) => p.v > 0);
    if (parts.length >= 2) {
      out.push({
        tone: 'info',
        title: '누가 얼마나 썼나',
        body: parts.map((p) => `${p.name} ${formatMan(p.v)}원 (${Math.round((p.v / cur.expense) * 100)}%)`).join(' · '),
      });
    }
  }

  // 10) 미분류 정리 요청
  const unc = cur.byMajor.get('미분류') ?? 0;
  if (unc > 0 && unc / cur.expense >= 0.1) {
    out.push({
      tone: 'tip',
      title: `미분류 ${formatMan(unc)}원`,
      body: '내역 탭에서 카테고리를 정해 주면 같은 가맹점은 다음부터 자동으로 분류돼요.',
    });
  }

  const order: Record<InsightTone, number> = { warn: 0, tip: 1, info: 2, good: 3 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}

export interface Subscription {
  merchant: string;
  amount: number;
  months: number;
}

/** 최근 3개월 중 2개월 이상, 같은 가맹점·비슷한 금액(±10%)이 나간 것 */
export function detectSubscriptions(txs: Transaction[], month: MonthKey): Subscription[] {
  const months = [month, shiftMonth(month, -1), shiftMonth(month, -2)];
  const map = new Map<string, Map<MonthKey, number[]>>();
  for (const t of txs) {
    if (t.kind !== 'expense' || t.business || !t.merchant) continue;
    const mk = txMonth(t.occurred_at);
    if (!months.includes(mk)) continue;
    if (!map.has(t.merchant)) map.set(t.merchant, new Map());
    const mm = map.get(t.merchant)!;
    mm.set(mk, [...(mm.get(mk) ?? []), t.amount]);
  }
  const out: Subscription[] = [];
  for (const [merchant, mm] of map) {
    if (mm.size < 2) continue;
    // 한 달에 한 번씩만 나간 경우
    if ([...mm.values()].some((v) => v.length > 1)) continue;
    const amounts = [...mm.values()].map((v) => v[0]);
    const avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    if (amounts.every((a) => Math.abs(a - avg) / avg <= 0.1)) {
      out.push({ merchant, amount: Math.round(amounts[0]), months: mm.size });
    }
  }
  return out.sort((a, b) => b.amount - a.amount);
}

/** 줄이면 좋은 곳: 변동지출 대분류 중 평소보다 많이 쓴 순 */
export function cutCandidates(txs: Transaction[], month: MonthKey): { major: string; amount: number; over: number }[] {
  const cur = summarize(txs, month);
  const fixedMajors = new Set(EXPENSE_GROUPS.filter((g) => g.fixed).map((g) => g.major));
  return sortedEntries(cur.byMajor)
    .filter(([m]) => !fixedMajors.has(m) && m !== '미분류')
    .map(([major, amount]) => {
      const prev = avgPrev(txs, month, (s) => s.byMajor.get(major) ?? 0) ?? amount;
      return { major, amount, over: amount - prev };
    })
    .slice(0, 5);
}
