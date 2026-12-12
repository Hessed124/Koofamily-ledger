// 카드: 결제수단 이름으로 카드 찾기, 결제일·사용 기간, 할부 회차, 실적, 연말정산 25%.
import { Card, CardBill, CardUsage, Member, Transaction } from '../types';
import { MonthKey, formatMan, monthKey, shiftMonth } from '../utils';

export function cardForMethod(cards: Card[], method: string | null | undefined, ownerId: string | null): Card | undefined {
  if (!method) return undefined;
  return cards
    .filter((c) => c.active && c.method_aliases.includes(method) && (!c.owner_user_id || c.owner_user_id === ownerId))
    .sort((a, b) => Number(b.owner_user_id === ownerId) - Number(a.owner_user_id === ownerId))[0];
}

export function cardOf(t: Transaction, cards: Card[]): Card | undefined {
  if (t.card_id) return cards.find((c) => c.id === t.card_id);
  return cardForMethod(cards, t.method, t.owner_user_id);
}

/** 결제월(YYYY-MM)의 실제 결제일 */
export function payDate(card: Card, billMonth: MonthKey): Date {
  const [y, m] = billMonth.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return new Date(y, m - 1, Math.min(card.pay_day, last));
}

/** 결제월의 사용 기간 */
export function cyclePeriod(card: Card, billMonth: MonthKey): { start: Date; end: Date } {
  const startMonth = shiftMonth(billMonth, -card.cycle_month_offset);
  const [y, m] = startMonth.split('-').map(Number);
  const start = new Date(y, m - 1, Math.min(card.cycle_start_day, new Date(y, m, 0).getDate()));
  const end = new Date(y, m, Math.min(card.cycle_start_day, new Date(y, m + 1, 0).getDate()));
  end.setDate(end.getDate() - 1);
  return { start, end };
}

/** 사용일 → 처음 청구되는 결제월 */
export function firstBillMonth(card: Card, used: Date): MonthKey {
  const d = new Date(used);
  d.setDate(d.getDate() - (card.cycle_start_day - 1));
  return shiftMonth(monthKey(d), card.cycle_month_offset);
}

export function cycleLabel(card: Card): string {
  const when = card.cycle_month_offset === 0 ? '당월' : card.cycle_month_offset === 1 ? '전월' : '전전월';
  if (card.cycle_start_day === 1) return `${when} 1일 ~ ${when} 말일`;
  const next = card.cycle_month_offset === 0 ? '익월' : card.cycle_month_offset === 1 ? '당월' : '전월';
  return `${when} ${card.cycle_start_day}일 ~ ${next} ${card.cycle_start_day - 1}일`;
}

export interface InstallmentInfo {
  t: Transaction;
  card?: Card;
  months: number;
  perMonth: number;
  /** 이미 결제된 회차 수 */
  paid: number;
  left: number;
  nextDate?: Date;
}

/** 보이는 할부 결제의 진행 상황 */
export function installments(txs: Transaction[], cards: Card[], today = new Date()): InstallmentInfo[] {
  const out: InstallmentInfo[] = [];
  for (const t of txs) {
    const n = t.installment_months ?? 1;
    if (t.kind !== 'expense' || n <= 1) continue;
    const card = cardOf(t, cards);
    const q = Math.floor(t.amount / n);
    const first = card ? firstBillMonth(card, new Date(t.occurred_at)) : shiftMonth(monthKey(new Date(t.occurred_at)), 1);
    let paid = 0;
    let nextDate: Date | undefined;
    for (let i = 0; i < n; i++) {
      const bm = shiftMonth(first, i);
      const d = card ? payDate(card, bm) : new Date(`${bm}-14T00:00:00`);
      if (d <= today) paid++;
      else if (!nextDate) nextDate = d;
    }
    const paidAmount = paid === 0 ? 0 : q * paid + (t.amount - q * n);
    out.push({ t, card, months: n, perMonth: q, paid, left: t.amount - paidAmount, nextDate });
  }
  return out.filter((i) => i.left > 0).sort((a, b) => b.t.occurred_at.localeCompare(a.t.occurred_at));
}

export interface Upcoming {
  date: Date;
  label: string;
  amount: number;
  kind: 'card' | 'loan' | 'recurring';
  detail?: string;
}

/** 카드별 다가오는 결제 (오늘 이후 첫 결제일) */
export function upcomingCardBills(cards: Card[], bills: CardBill[], today = new Date()): Upcoming[] {
  const out: Upcoming[] = [];
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  for (const c of cards.filter((x) => x.active && x.card_type === 'credit')) {
    for (const off of [0, 1, 2]) {
      const bm = shiftMonth(monthKey(today), off);
      const d = payDate(c, bm);
      if (d < t0) continue;
      const b = bills.find((x) => x.card_id === c.id && x.bill_month.slice(0, 7) === bm);
      const amount = (b?.lump ?? 0) + (b?.installment ?? 0);
      out.push({
        date: d,
        label: c.name,
        amount,
        kind: 'card',
        detail: b?.installment ? `할부 ${formatMan(b.installment)} 포함` : undefined,
      });
      break;
    }
  }
  return out;
}

/** 아직 청구되지 않은 할부금 합계 (숨김 포함) */
export function remainingInstallments(cards: Card[], bills: CardBill[], today = new Date()): number {
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return bills.reduce((a, b) => {
    const c = cards.find((x) => x.id === b.card_id);
    if (!c) return a;
    return payDate(c, b.bill_month.slice(0, 7)) >= t0 ? a + b.installment : a;
  }, 0);
}

export interface PerformanceInfo {
  card: Card;
  used: number;
  target: number;
  pct: number;
}

export function performance(cards: Card[], usage: CardUsage[]): PerformanceInfo[] {
  return cards
    .filter((c) => c.active && c.performance_target)
    .map((c) => {
      const used = usage.find((u) => u.card_id === c.id)?.amount ?? 0;
      const target = c.performance_target!;
      return { card: c, used, target, pct: used / target };
    });
}

export interface YearEndInfo {
  member: Member;
  salary: number;
  threshold: number;
  credit: number;
  check: number;
  total: number;
}

/** 연말정산 신용카드 등 소득공제 문턱(총급여 25%) — 카드 사용액만 본다 */
export function yearEnd(members: Member[], cards: Card[], yearUsage: CardUsage[]): YearEndInfo[] {
  return members
    .filter((m) => m.annual_salary && m.annual_salary > 0)
    .map((m) => {
      const mine = cards.filter((c) => c.owner_user_id === m.user_id);
      const sum = (type: Card['card_type']) =>
        mine.filter((c) => c.card_type === type).reduce((a, c) => a + (yearUsage.find((u) => u.card_id === c.id)?.amount ?? 0), 0);
      const credit = sum('credit');
      const check = sum('check');
      return { member: m, salary: m.annual_salary!, threshold: m.annual_salary! * 0.25, credit, check, total: credit + check };
    });
}

/** 카드 실적·연말정산 피드백 */
export function cardInsights(
  cards: Card[],
  usage: CardUsage[],
  members: Member[],
  yearUsage: CardUsage[],
  today = new Date(),
): import('../insights').Insight[] {
  const out: import('../insights').Insight[] = [];
  for (const p of performance(cards, usage)) {
    if (p.pct >= 1) {
      out.push({
        tone: 'good',
        title: `${p.card.name} 실적 채웠어요`,
        body: `이번 달 ${formatMan(p.used)} / 기준 ${formatMan(p.target)}. 다음 달 혜택은 확보됐으니 이제는 체크카드로 써도 돼요.`,
      });
    } else if (today.getDate() >= 18 && p.pct >= 0.5) {
      out.push({
        tone: 'tip',
        title: `${p.card.name} 실적 ${formatMan(p.target - p.used)}원 남음`,
        body: `${formatMan(p.used)} / ${formatMan(p.target)}. 어차피 쓸 생활비를 이 카드로 몰면 다음 달 혜택을 받아요.`,
      });
    }
  }
  for (const y of yearEnd(members, cards, yearUsage)) {
    if (y.total >= y.threshold) {
      out.push({
        tone: 'info',
        title: `${y.member.display_name} 카드 사용액이 총급여 25%를 넘었어요`,
        body: `올해 ${formatMan(y.total)} / 문턱 ${formatMan(y.threshold)}. 이제부터는 체크카드·현금영수증(공제율 30%)이 신용카드(15%)보다 유리해요. 실적이 필요한 카드만 신용카드로 쓰세요.`,
      });
    } else if (y.threshold - y.total <= 1_000_000) {
      out.push({
        tone: 'tip',
        title: `${y.member.display_name} 25% 문턱까지 ${formatMan(y.threshold - y.total)}원`,
        body: '문턱을 넘은 뒤부터는 체크카드를 쓰는 게 연말정산에 유리해요.',
      });
    }
  }
  return out;
}
