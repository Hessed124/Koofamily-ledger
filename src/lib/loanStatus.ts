// 대출 현재 상태 — "실제 잔액 + 실제 상환 기록" 기준
//
// 계산한 상환 스케줄은 은행 고지액과 회차마다 조금씩 달라(일할 이자, 휴일, 우대 변동) 시간이 지나면 어긋난다.
// 그래서 숫자의 기준을 바꾼다.
//   남은 원금 = 마지막으로 적은 실제 잔액(은행 앱) − 그 이후 상환 기록의 원금 − 중도상환
//   상환 알림의 원금/이자 = 은행이 알려준 값, 없으면 "잔액 × 금리 × 지난 납부일부터 날수 / 365" 로 이자 추정
//   다가오는 납부액 = 지난번 실제 납부액 (거치 중이면 이자 추정)
// 스케줄 계산(buildSchedule)은 납부일·거치 여부·현재 금리를 알아내는 데만 쓴다.
import { BaseRate, Loan, LoanSummary, Prepayment, RateOverride, addMonths, buildSchedule, ymd } from './loanSchedule';
import { Transaction } from '../types';

export interface LoanBalance {
  loan_id: string;
  as_of: string; // YYYY-MM-DD
  balance: number;
  memo: string | null;
}

export interface NextDue {
  date: string;
  amount: number;
  principal: number;
  interest: number;
  grace: boolean;
  /** 지난번 실제 납부액을 쓴 게 아니라 계산으로 추정한 값 */
  estimated: boolean;
}

export interface LoanStatus {
  balance: number;
  /** 잔액이 어디서 나왔는지 */
  balanceNote: string;
  /** 실제 잔액을 한 번도 안 적었으면 true (계산 추정치) */
  balanceEstimated: boolean;
  anchor: LoanBalance | null;
  paidPrincipal: number;
  progress: number;
  currentRate: number;
  currentRateSource: string;
  nextReset: LoanSummary['nextReset'];
  endDate: string;
  graceEnd: string | null;
  inGrace: boolean;
  /** 이 대출로 연결된 상환 기록 (최근 순) */
  payments: Transaction[];
  lastPaid: Transaction | null;
  nextDue: NextDue | null;
  /** 지금 금리가 계속된다고 보고 앞으로 낼 이자 (추정) */
  remainingInterest: number;
}

const DAY = 86400_000;
const days = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / DAY);

function monthsBetween(a: string, b: string): number {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
}

export function loanStatus(
  loan: Loan,
  linkedTx: Transaction[],
  balances: LoanBalance[],
  prepayments: Prepayment[],
  baseRates: BaseRate[],
  overrides: RateOverride[],
  today: string = ymd(new Date()),
): LoanStatus {
  // 납부일·거치·금리만 쓰는 기준 스케줄
  const sched = buildSchedule(loan, baseRates, overrides, prepayments, today);
  const endDate = sched.endDate;
  const graceEnd = loan.grace_months > 0 ? addMonths(loan.start_date, loan.grace_months) : null;
  const inGrace = !!graceEnd && today < graceEnd;
  const payments = linkedTx
    .filter((t) => t.loan_id === loan.id && t.kind === 'repayment')
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));

  const bal = balanceAt(loan, today, payments, balances, prepayments, sched);
  const rate = sched.currentRate;

  // 다음 납부
  const nextRow = sched.rows.find((r) => r.date >= today) ?? null;
  const lastPaid = payments[0] ?? null;
  let nextDue: NextDue | null = null;
  if (nextRow && bal.balance > 0) {
    const prevDate = periodStartFor(loan, nextRow.date, lastPaid);
    const estInterest = Math.round((bal.balance * rate) / 100 * Math.max(1, days(prevDate, nextRow.date)) / 365);
    if (nextRow.grace || loan.method === 'bullet') {
      nextDue = { date: nextRow.date, amount: estInterest, principal: 0, interest: estInterest, grace: nextRow.grace, estimated: true };
    } else if (lastPaid && (lastPaid.principal_part ?? 0) > 0 && loan.method === 'equal_payment') {
      // 원리금균등: 매번 거의 같은 금액 → 지난번 실제 납부액
      const interest = Math.min(lastPaid.amount, estInterest);
      nextDue = { date: nextRow.date, amount: lastPaid.amount, principal: lastPaid.amount - interest, interest, grace: false, estimated: false };
    } else {
      // 원금균등이거나 아직 원금 상환 기록이 없으면: 남은 원금 ÷ 남은 회차 + 이자
      const left = Math.max(1, sched.rows.filter((r) => r.date >= nextRow.date && !r.grace).length);
      const principal = loan.method === 'equal_payment' ? Math.max(0, nextRow.payment - estInterest) : Math.round(bal.balance / left);
      const p = Math.min(bal.balance, principal);
      nextDue = { date: nextRow.date, amount: p + estInterest, principal: p, interest: estInterest, grace: false, estimated: true };
    }
  }

  // 앞으로 낼 이자 (지금 잔액·금리가 이어진다고 보고)
  let remainingInterest = 0;
  if (bal.balance > 0 && nextRow) {
    const start = addMonths(nextRow.date, -loan.pay_interval_months);
    const term = Math.max(loan.pay_interval_months, monthsBetween(start, endDate));
    const graceLeft = graceEnd && graceEnd > start ? Math.min(term - 1, monthsBetween(start, graceEnd)) : 0;
    const synthetic: Loan = {
      ...loan,
      principal: bal.balance,
      start_date: start,
      term_months: term,
      grace_months: Math.max(0, graceLeft),
      rate_type: 'fixed',
      fixed_rate: rate,
      fixed_months: null,
    };
    remainingInterest = buildSchedule(synthetic, [], [], [], start).totalInterest;
  }

  const paidPrincipal = Math.max(0, loan.principal - bal.balance);
  return {
    balance: bal.balance,
    balanceNote: bal.note,
    balanceEstimated: bal.estimated,
    anchor: bal.anchor,
    paidPrincipal,
    progress: loan.principal ? Math.min(1, paidPrincipal / loan.principal) : 0,
    currentRate: rate,
    currentRateSource: sched.currentRateSource,
    nextReset: sched.nextReset,
    endDate,
    graceEnd,
    inGrace,
    payments,
    lastPaid,
    nextDue,
    remainingInterest,
  };
}

/** date 시점의 남은 원금 */
export function balanceAt(
  loan: Loan,
  date: string,
  payments: Transaction[],
  balances: LoanBalance[],
  prepayments: Prepayment[],
  sched?: LoanSummary,
): { balance: number; note: string; estimated: boolean; anchor: LoanBalance | null } {
  const anchor =
    balances
      .filter((b) => b.loan_id === loan.id && b.as_of <= date)
      .sort((a, b) => b.as_of.localeCompare(a.as_of))[0] ?? null;
  const since = anchor?.as_of ?? null;
  const prepaid = prepayments
    .filter((p) => p.loan_id === loan.id && p.paid_on <= date && (!since || p.paid_on > since))
    .reduce((a, p) => a + p.amount, 0);

  if (!anchor) {
    // 실제 잔액을 아직 안 적었다 → 상환 기록이 있으면 원금에서 빼고, 없으면 스케줄 추정
    const paid = payments.filter((t) => t.loan_id === loan.id && localYmd(t.occurred_at) <= date).reduce((a, t) => a + (t.principal_part ?? 0), 0);
    if (loan.payroll_deduction || paid === 0) {
      const s = sched && date === ymd(new Date()) ? sched : buildSchedule(loan, [], [], prepayments.filter((p) => p.loan_id === loan.id), date);
      const est = date < loan.start_date ? loan.principal : s.balance;
      const same = est === loan.principal;
      return {
        balance: Math.max(0, est),
        note: same ? '아직 원금을 갚기 전이라 빌린 원금 그대로예요.' : '계산한 추정치예요. 은행 앱의 실제 남은 원금을 한 번 넣어 주세요.',
        estimated: !same,
        anchor: null,
      };
    }
    return {
      balance: Math.max(0, loan.principal - paid - prepaid),
      note: '대출 원금에서 상환 기록의 원금을 뺐어요. 은행 앱의 실제 남은 원금을 넣으면 더 정확해요.',
      estimated: true,
      anchor: null,
    };
  }

  if (loan.payroll_deduction) {
    // 급여 공제: 통장 기록이 없으니 실제 잔액 이후는 그 잔액에서 다시 계산한 추정
    const end = addMonths(loan.start_date, loan.term_months);
    const term = Math.max(1, monthsBetween(anchor.as_of, end));
    const synthetic: Loan = { ...loan, principal: anchor.balance, start_date: anchor.as_of, term_months: term, grace_months: 0 };
    const s = buildSchedule(synthetic, [], [], [], date);
    const bal = date === anchor.as_of ? anchor.balance : s.balance - prepaid;
    return {
      balance: Math.max(0, bal),
      note: `${anchor.as_of.slice(5).replace('-', '/')} 실제 잔액 기준${date > anchor.as_of ? ', 이후 월급 공제분은 추정' : ''}`,
      estimated: date > anchor.as_of,
      anchor,
    };
  }

  const after = payments.filter((t) => t.loan_id === loan.id && localYmd(t.occurred_at) > anchor.as_of && localYmd(t.occurred_at) <= date);
  const paid = after.reduce((a, t) => a + (t.principal_part ?? 0), 0);
  return {
    balance: Math.max(0, anchor.balance - paid - prepaid),
    note: `${anchor.as_of.slice(5).replace('-', '/')} 실제 잔액 기준${after.length ? `, 이후 상환 ${after.length}건 원금 반영` : ''}`,
    estimated: false,
    anchor,
  };
}

/**
 * 상환 금액을 원금/이자로 나눈다 (은행이 알려준 숫자가 없을 때의 추정).
 * 이자 = 그 시점 남은 원금 × 금리 × (지난 납부일부터 날수) / 365
 */
export function estimateSplit(loan: Loan, st: LoanStatus, amount: number, date: string): { principal: number; interest: number } {
  const graceEnd = st.graceEnd;
  if ((graceEnd && date < graceEnd) || loan.method === 'bullet') return { principal: 0, interest: amount };
  const prev = st.payments.find((t) => localYmd(t.occurred_at) < date) ?? null;
  const prevDate = periodStartFor(loan, date, prev);
  const interest = Math.min(amount, Math.max(0, Math.round((st.balance * st.currentRate) / 100 * Math.max(1, days(prevDate, date)) / 365)));
  return { principal: amount - interest, interest };
}

/**
 * 이자 계산 기간의 시작일: 지난 납부일. 단, 한 회차(납부 주기)보다 길게 잡지 않는다.
 * (지난 상환이 지출로 잡혀 있어 연결이 안 됐거나 기록이 빠져도 이자가 두 배로 잡히지 않게)
 */
function periodStartFor(loan: Loan, date: string, prev: Transaction | null): string {
  const oneBack = addMonths(date, -loan.pay_interval_months);
  const p = prev ? localYmd(prev.occurred_at) : null;
  return p && p > oneBack ? p : oneBack;
}

/** 거래 시각(UTC ISO)을 한국 시간 날짜(YYYY-MM-DD)로. 새벽 출금이 전날로 잡히지 않게 */
export function localYmd(iso: string): string {
  return ymd(new Date(iso));
}
