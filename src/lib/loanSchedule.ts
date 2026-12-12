// 대출 상환 스케줄 계산.
// - 거치기간: 이자만 낸다
// - 상환방식: 원리금균등 / 원금균등 / 만기일시
// - 납부주기: 1·2·3·6·12개월 (3개월 납부면 3개월치 이자 + 원금을 한 번에)
// - 금리: 고정 / 변동(기준금리 + 가산금리, 변동주기마다 재산정) / 혼합(처음 N개월 고정 후 변동)
// - 은행이 알려준 실제 금리(override)가 있으면 그 금리를 우선한다
// - 중도상환은 그 이후 회차부터 원금이 줄어든 것으로 다시 계산한다
//
// 이자는 "잔액 × 연이율 × 주기개월/12" 로 계산한다. 은행은 일수(일/365)로 계산하는 경우가 많아
// 회차별로 몇백~몇천 원 차이가 날 수 있다.

export type RepayMethod = 'equal_payment' | 'equal_principal' | 'bullet';
export type RateType = 'fixed' | 'variable' | 'mixed';
export type BaseIndex = 'cofix_new' | 'cofix_balance' | 'cofix_new_balance' | 'cd91' | 'pubfund' | 'manual';

export interface Loan {
  id: string;
  household_id: string;
  owner_user_id: string | null;
  name: string;
  lender: string | null;
  principal: number;
  start_date: string; // YYYY-MM-DD
  term_months: number;
  grace_months: number;
  method: RepayMethod;
  pay_interval_months: number;
  pay_day: number;
  rate_type: RateType;
  fixed_rate: number | null;
  fixed_months: number | null;
  base_index: BaseIndex | null;
  spread: number | null;
  reset_months: number | null;
  /** 기준금리 하한 (예: 관광기금 2.25) */
  base_floor?: number | null;
  /** 월급에서 먼저 공제되는 대출 (통장에서 따로 안 나감) */
  payroll_deduction?: boolean;
  /** 사업용 대출: 사업 장부에서 따로 관리. 가계부에는 납부일만 보여준다 */
  business?: boolean;
  closed: boolean;
  memo: string | null;
}

export interface BaseRate {
  index_code: string;
  effective_date: string;
  ref_period: string | null;
  rate: number;
}

export interface RateOverride {
  loan_id: string;
  effective_date: string;
  rate: number;
  memo: string | null;
}

export interface Prepayment {
  id: string;
  loan_id: string;
  paid_on: string;
  amount: number;
  fee: number;
}

export interface ScheduleRow {
  no: number;
  date: string;
  rate: number;
  rateSource: string;
  principal: number;
  interest: number;
  payment: number;
  prepaid: number;
  balanceAfter: number;
  grace: boolean;
  past: boolean;
  projected: boolean; // 아직 공시되지 않은 미래 기준금리를 현재 값으로 가정한 회차
}

export interface LoanSummary {
  rows: ScheduleRow[];
  balance: number;
  currentRate: number;
  currentRateSource: string;
  next: ScheduleRow | null;
  paidPrincipal: number;
  paidInterest: number;
  remainingInterest: number;
  totalInterest: number;
  progress: number; // 0~1 원금 상환 진행률
  endDate: string;
  nextReset: { date: string; rate: number; base: number; baseLabel: string; delta: number } | null;
}

export const BASE_INDEX_LABEL: Record<BaseIndex, string> = {
  cofix_new: 'COFIX 신규취급액',
  cofix_balance: 'COFIX 잔액',
  cofix_new_balance: 'COFIX 신잔액',
  cd91: 'CD 91일물',
  pubfund: '공자기금 융자계정 변동금리 (분기 고시)',
  manual: '직접 입력',
};

export const METHOD_LABEL: Record<RepayMethod, string> = {
  equal_payment: '원리금균등',
  equal_principal: '원금균등',
  bullet: '만기일시',
};

export const RATE_TYPE_LABEL: Record<RateType, string> = {
  fixed: '고정금리',
  variable: '변동금리',
  mixed: '혼합형',
};

// ---------- 날짜 ----------
function parse(d: string): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day);
}
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** months 개월 뒤 같은 날 (말일 넘치면 그 달 말일) */
export function addMonths(d: string, months: number, day?: number): string {
  const s = parse(d);
  const target = new Date(s.getFullYear(), s.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day && day > 0 ? day : s.getDate(), last));
  return ymd(target);
}

// ---------- 금리 ----------
function latestBase(rates: BaseRate[], index: string, onOrBefore: string): BaseRate | null {
  let best: BaseRate | null = null;
  for (const r of rates) {
    if (r.index_code !== index || r.effective_date > onOrBefore) continue;
    if (!best || r.effective_date > best.effective_date) best = r;
  }
  return best;
}

interface RateInfo {
  rate: number;
  source: string;
  projected: boolean;
}

/** periodStart 시점에 적용되는 연이율 */
export function rateAt(
  loan: Loan,
  periodStart: string,
  baseRates: BaseRate[],
  overrides: RateOverride[],
  today: string,
): RateInfo {
  // 변동 구간이 시작되는 날
  const variableFrom =
    loan.rate_type === 'variable'
      ? loan.start_date
      : loan.rate_type === 'mixed'
        ? addMonths(loan.start_date, loan.fixed_months ?? 0)
        : null;

  // 이번 기간의 재산정일 (고정 구간이면 대출일)
  let resetDate = loan.start_date;
  if (variableFrom && periodStart >= variableFrom && loan.base_index === 'pubfund') {
    resetDate = quarterStart(periodStart) > variableFrom ? quarterStart(periodStart) : variableFrom;
  } else if (variableFrom && periodStart >= variableFrom) {
    const step = loan.reset_months || 6;
    resetDate = variableFrom;
    for (let k = 1; ; k++) {
      const nd = addMonths(variableFrom, k * step);
      if (nd > periodStart) break;
      resetDate = nd;
    }
  }

  // 1) 은행이 알려준 실제 금리 (이번 재산정일 이후 등록된 최신 것)
  const ov = overrides
    .filter((o) => o.effective_date <= periodStart && o.effective_date >= resetDate)
    .sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0];
  if (ov) return { rate: Number(ov.rate), source: '은행 안내 금리', projected: false };

  // 2) 고정 구간
  if (!variableFrom || periodStart < variableFrom) {
    return { rate: Number(loan.fixed_rate ?? 0), source: '고정', projected: false };
  }

  // 3) 변동: 재산정일 기준 최신 공시 기준금리 + 가산금리
  const spread = Number(loan.spread ?? 0);
  if (!loan.base_index || loan.base_index === 'manual') {
    // 기준금리를 자동으로 못 따라가면 마지막으로 등록된 실제 금리를 계속 쓴다
    const lastOv = overrides
      .filter((o) => o.effective_date <= periodStart)
      .sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0];
    return {
      rate: lastOv ? Number(lastOv.rate) : Number(loan.fixed_rate ?? 0),
      source: lastOv ? '은행 안내 금리' : '처음 금리',
      projected: resetDate > today,
    };
  }
  const base = latestBase(baseRates, loan.base_index, resetDate);
  if (!base) {
    // 대출 시점 기준금리 기록이 없으면 처음 금리(fixed_rate 칸)를 쓴다
    return { rate: Number(loan.fixed_rate ?? spread), source: '처음 금리 (기준금리 기록 없음)', projected: false };
  }
  const b = applyFloor(loan, Number(base.rate));
  return {
    rate: Math.round((b + spread) * 1000) / 1000,
    source: `${BASE_INDEX_LABEL[loan.base_index]} ${b.toFixed(2)}%${b !== Number(base.rate) ? ' (하한)' : ''} ${spread >= 0 ? '+' : '−'} ${Math.abs(spread).toFixed(2)}%`,
    projected: resetDate > today,
  };
}

// ---------- 스케줄 ----------
export function buildSchedule(
  loan: Loan,
  baseRates: BaseRate[],
  overrides: RateOverride[],
  prepayments: Prepayment[],
  today: string = ymd(new Date()),
): LoanSummary {
  const interval = loan.pay_interval_months || 1;
  const n = Math.max(1, Math.ceil(loan.term_months / interval));
  const graceN = Math.min(n - 1, Math.floor(loan.grace_months / interval));
  const rows: ScheduleRow[] = [];
  let bal = loan.principal;
  let prev = loan.start_date;
  const preps = [...prepayments].sort((a, b) => a.paid_on.localeCompare(b.paid_on));

  for (let i = 1; i <= n && bal > 0; i++) {
    const date = addMonths(loan.start_date, i * interval, loan.pay_day);

    // 이 기간 안의 중도상환은 기간 시작에 반영 (근사)
    let prepaid = 0;
    for (const p of preps) {
      if (p.paid_on > prev && p.paid_on <= date) prepaid += p.amount;
    }
    if (prepaid) bal = Math.max(0, bal - prepaid);
    if (bal <= 0) {
      rows.push({ no: i, date, rate: 0, rateSource: '', principal: 0, interest: 0, payment: 0, prepaid, balanceAfter: 0, grace: false, past: date <= today, projected: false });
      break;
    }

    const ri = rateAt(loan, prev, baseRates, overrides, today);
    const r = (ri.rate / 100) * (interval / 12);
    const interest = Math.round(bal * r);
    const isGrace = i <= graceN;
    const remaining = n - i + 1;
    let principal = 0;

    if (isGrace) principal = 0;
    else if (i === n) principal = bal;
    else if (loan.method === 'bullet') principal = 0;
    else if (loan.method === 'equal_principal') principal = Math.round(bal / remaining);
    else {
      const pay = r === 0 ? bal / remaining : (bal * r) / (1 - Math.pow(1 + r, -remaining));
      principal = Math.round(pay - bal * r);
    }
    principal = Math.min(principal, bal);
    bal -= principal;

    rows.push({
      no: i,
      date,
      rate: ri.rate,
      rateSource: ri.source,
      principal,
      interest,
      payment: principal + interest,
      prepaid,
      balanceAfter: bal,
      grace: isGrace,
      past: date <= today,
      projected: ri.projected,
    });
    prev = date;
  }

  const past = rows.filter((r) => r.past);
  const future = rows.filter((r) => !r.past);
  const paidPrincipal = past.reduce((a, r) => a + r.principal + r.prepaid, 0);
  const paidInterest = past.reduce((a, r) => a + r.interest, 0);
  const remainingInterest = future.reduce((a, r) => a + r.interest, 0);
  const lastPast = past[past.length - 1];
  const balance = lastPast ? lastPast.balanceAfter : loan.principal - (preps.filter((p) => p.paid_on <= today).reduce((a, p) => a + p.amount, 0));
  const cur = rateAt(loan, today, baseRates, overrides, today);

  // 다음 금리 재산정 예상
  let nextReset: LoanSummary['nextReset'] = null;
  if (loan.rate_type !== 'fixed' && loan.base_index && loan.base_index !== 'manual') {
    const variableFrom = loan.rate_type === 'variable' ? loan.start_date : addMonths(loan.start_date, loan.fixed_months ?? 0);
    const step = loan.base_index === 'pubfund' ? 3 : loan.reset_months || 6;
    let d = loan.base_index === 'pubfund' ? quarterStart(today) : variableFrom;
    for (let k = 1; d <= today; k++) d = loan.base_index === 'pubfund' ? addMonths(quarterStart(today), 3) : addMonths(variableFrom, k * step);
    const latest = latestBase(baseRates, loan.base_index, '9999-12-31');
    const end = rows[rows.length - 1]?.date ?? today;
    if (latest && d <= end) {
      const projected = Math.round((applyFloor(loan, Number(latest.rate)) + Number(loan.spread ?? 0)) * 1000) / 1000;
      nextReset = {
        date: d,
        rate: projected,
        base: Number(latest.rate),
        baseLabel: `${BASE_INDEX_LABEL[loan.base_index]} (${latest.effective_date} 공시)`,
        delta: Math.round((projected - cur.rate) * 1000) / 1000,
      };
    }
  }

  return {
    rows,
    balance: Math.max(0, balance),
    currentRate: cur.rate,
    currentRateSource: cur.source,
    next: future[0] ?? null,
    paidPrincipal,
    paidInterest,
    remainingInterest,
    totalInterest: paidInterest + remainingInterest,
    progress: loan.principal ? Math.min(1, paidPrincipal / loan.principal) : 0,
    endDate: rows[rows.length - 1]?.date ?? loan.start_date,
    nextReset,
  };
}

/** 이번 달(YYYY-MM)에 납부 예정인 회차들 */
export function dueInMonth(summary: LoanSummary, month: string): ScheduleRow[] {
  return summary.rows.filter((r) => r.date.startsWith(month));
}

/** 그 날이 속한 분기의 첫날 (YYYY-MM-DD) */
export function quarterStart(date: string): string {
  const y = date.slice(0, 4);
  const m = Number(date.slice(5, 7));
  return `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
}

function applyFloor(loan: Loan, base: number): number {
  return loan.base_floor != null ? Math.max(base, Number(loan.base_floor)) : base;
}
