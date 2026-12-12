import { Fragment, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useLedger } from '../data';
import { buildInsights, sortedEntries, summarize } from '../insights';
import { colorOf } from '../../supabase/functions/_shared/categories.ts';
import { formatKRWBare, formatMan, monthKey, shiftMonth, txMonth } from '../utils';
import { DonutChart } from './DonutChart';
import { MonthNav, ScreenProps } from './MonthNav';
import { InsightCard } from './Feedback';
import { useLoanSummaries } from './Loans';
import { cardInsights, remainingInstallments, upcomingCardBills, Upcoming } from '../lib/cards';
import { localYmd } from '../lib/loanStatus';
import { CalendarCheck } from 'lucide-react';
import { TxRow } from './Transactions';
import { ExcelImportModal } from './ExcelImportModal';
import { FileSpreadsheet } from 'lucide-react';

export function Dashboard({ month, setMonth, goto, openMore }: ScreenProps) {
  const { transactions, budgets, members, cards, cardBills, cardUsage, recurring } = useLedger();
  const [hover, setHover] = useState<number | null>(null);
  /** 도넛 범례에서 펼친 대분류 */
  const [openMajor, setOpenMajor] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const cur = useMemo(() => summarize(transactions, month), [transactions, month]);
  // 진행 중인 달은 지난달 "같은 날짜까지"와 비교
  const prev = useMemo(() => {
    const isNow = month === monthKey();
    const cutDay = new Date().getDate();
    const subset = isNow ? transactions.filter((t) => new Date(t.occurred_at).getDate() <= cutDay) : transactions;
    return summarize(subset, shiftMonth(month, -1));
  }, [transactions, month]);
  const loanItems = useLoanSummaries();
  const insights = useMemo(
    () => [
      ...buildInsights(transactions, month, budgets, members, new Date(), loanItems),
      ...(month === monthKey() ? cardInsights(cards, cardUsage.thisMonth, members, cardUsage.year) : []),
    ],
    [transactions, month, budgets, members, loanItems, cards, cardUsage],
  );
  // 다가오는 결제 (35일 안): 카드값, 대출, 반복 지출
  const upcoming = useMemo(() => {
    const now = new Date();
    const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const limit = new Date(t0.getTime() + 35 * 86400_000);
    const list: Upcoming[] = upcomingCardBills(cards, cardBills, now).filter((u) => u.amount > 0);
    for (const { loan, s } of loanItems) {
      if (loan.closed || loan.payroll_deduction) continue; // 급여 공제는 통장에서 안 나감
      const r = s.nextDue;
      if (r && new Date(r.date) >= t0)
        list.push({
          date: new Date(r.date),
          label: loan.name,
          amount: r.amount,
          kind: 'loan',
          detail: r.grace ? '거치 · 이자만' : `${r.estimated ? '예상 ' : '지난번과 같은 금액 · '}이자 약 ${formatMan(r.interest)}`,
        });
    }
    for (const r of recurring.filter((x) => x.active && x.kind === 'expense')) {
      for (const off of [0, 1]) {
        const d = new Date(now.getFullYear(), now.getMonth() + off, 1);
        d.setDate(Math.min(r.day_of_month, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
        if (d >= t0) {
          list.push({ date: d, label: r.name, amount: r.amount, kind: 'recurring' });
          break;
        }
      }
    }
    return list.filter((u) => u.date <= limit).sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [cards, cardBills, loanItems, recurring]);
  const instLeft = useMemo(() => remainingInstallments(cards, cardBills), [cards, cardBills]);
  const showReview = new Date().getDate() <= 7 && month === monthKey();
  const openLoans = loanItems.filter((i) => !i.loan.closed);
  const loanBalance = openLoans.reduce((a, i) => a + i.s.balance, 0);
  const loanDue = openLoans
    .filter((i) => !i.loan.payroll_deduction && i.s.nextDue?.date.startsWith(month) && !i.s.payments.some((t) => localYmd(t.occurred_at).slice(0, 7) === month))
    .map((i) => i.s.nextDue!);

  const segments = sortedEntries(cur.byMajor).map(([label, value]) => ({ label, value, color: colorOf(label) }));
  // 펼친 대분류의 소분류별 금액
  const minors = useMemo(() => {
    if (!openMajor) return [];
    const m = new Map<string, number>();
    for (const t of transactions) {
      if (t.business || t.major !== openMajor || txMonth(t.occurred_at) !== month) continue;
      if (t.kind !== 'expense' && t.kind !== 'refund') continue;
      const k = t.minor || '소분류 없음';
      m.set(k, (m.get(k) ?? 0) + (t.kind === 'refund' ? -t.amount : t.amount));
    }
    return [...m.entries()].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]);
  }, [openMajor, transactions, month]);
  const deltaPct = prev.expense > 0 ? Math.round(((cur.expense - prev.expense) / prev.expense) * 100) : null;
  const recent = transactions.filter((t) => txMonth(t.occurred_at) === month).slice(0, 5);

  return (
    <div className="screen">
      <div className="dash-hero">
        <MonthNav month={month} setMonth={setMonth} />
        <span className="dash-net-label">이번 달 쓴 돈 · Spent</span>
        <h1 className="dash-net">
          <span className="currency-mark">₩</span>
          {formatKRWBare(cur.expense)}
        </h1>
        {deltaPct !== null && (
          <div className="dash-delta">
            {month === monthKey() ? '지난달 같은 날보다' : '지난달보다'}{' '}
            <span className={`dash-delta-value ${deltaPct > 0 ? 'neg' : ''}`}>
              {deltaPct > 0 ? '▲' : '▼'} {Math.abs(deltaPct)}%
            </span>
          </div>
        )}
      </div>

      <div className="dash-split">
        <div className="dash-split-cell">
          <span className="eyebrow" style={{ color: 'var(--pos)' }}>들어온 돈</span>
          <span className="dash-split-amount">₩ {formatKRWBare(cur.income)}</span>
        </div>
        <div className="dash-split-divider" />
        <div className="dash-split-cell right">
          <span className="eyebrow">남은 돈{cur.repayment ? ' (상환 후)' : ''}</span>
          <span className="dash-split-amount" style={{ color: cur.net < 0 ? 'var(--neg)' : 'var(--pos)' }}>
            {cur.net < 0 ? '−' : ''}₩ {formatKRWBare(Math.abs(cur.net))}
          </span>
        </div>
      </div>

      {showReview && openMore && (
        <button className="card review-banner" onClick={() => openMore('review')}>
          <CalendarCheck size={18} />
          <span>
            <b>지난달 정리</b>가 나왔어요. 둘이 같이 5분만 봐요.
          </span>
          <ArrowRight size={14} />
        </button>
      )}

      {budgets.length > 0 && (
        <div className="card">
          <span className="eyebrow">예산</span>
          {budgets.map((b) => {
            const spent = cur.byMajor.get(b.major) ?? 0;
            const pct = Math.min(1, spent / b.monthly_amount);
            return (
              <div key={b.major} className="bar-row budget-row">
                <span>{b.major}</span>
                <div className="bar">
                  <div
                    className="bar-fill"
                    style={{ width: `${pct * 100}%`, background: spent > b.monthly_amount ? 'var(--neg)' : colorOf(b.major) }}
                  />
                </div>
                <span className="bar-value tabular">
                  {formatMan(spent)} / {formatMan(b.monthly_amount)}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {members.length > 1 && cur.expense > 0 && (
        <div className="card">
          <span className="eyebrow">누가 썼나</span>
          {members.map((m) => {
            const v = cur.byMember.get(m.user_id) ?? 0;
            return (
              <div key={m.user_id} className="bar-row budget-row">
                <span>{m.display_name}</span>
                <div className="bar">
                  <div className="bar-fill" style={{ width: `${(v / cur.expense) * 100}%`, background: m.color }} />
                </div>
                <span className="bar-value tabular">{formatMan(v)}</span>
              </div>
            );
          })}
        </div>
      )}

      {segments.length > 0 && (
        <div className="donut-card">
          <div className="donut-card-header">
            <span className="eyebrow">어디에 썼나</span>
            <span className="donut-card-total tabular">고정 {formatMan(cur.fixed)} · 변동 {formatMan(cur.variable)}</span>
          </div>
          <div className="donut-wrap">
            <DonutChart
              segments={segments}
              hoveredIndex={hover}
              onHoverChange={setHover}
              centerLabel={hover !== null ? segments[hover].label : '지출'}
              centerValue={formatMan(hover !== null ? segments[hover].value : cur.expense)}
            />
          </div>
          <ul className="donut-legend">
            {segments.map((s, i) => (
              <Fragment key={s.label}>
                <li
                  className={hover === i || openMajor === s.label ? 'active' : hover !== null ? 'dimmed' : ''}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => setOpenMajor(openMajor === s.label ? null : s.label)}
                  style={{ cursor: 'pointer' }}
                >
                  <span className="legend-dot" style={{ background: s.color }} />
                  <span className="legend-name">{s.label}</span>
                  <span className="legend-pct">{Math.round((s.value / cur.expense) * 100)}%</span>
                  <span className="legend-amount tabular">{formatKRWBare(s.value)}</span>
                </li>
                {openMajor === s.label && minors.length > 0 && (
                  <li className="minor-break">
                    {minors.map(([name, v]) => (
                      <div key={name} className="row">
                        <span>{name}</span>
                        <span className="tabular">
                          {s.value > 0 ? `${Math.round((v / s.value) * 100)}% · ` : ''}
                          {formatKRWBare(v)}
                        </span>
                      </div>
                    ))}
                  </li>
                )}
              </Fragment>
            ))}
          </ul>
        </div>
      )}

      <div className="section">
        <div className="dash-section-title">
          <h2 className="serif">최근 내역</h2>
          <button className="link-btn" onClick={() => goto('transactions')}>
            전체 보기 <ArrowRight size={14} />
          </button>
        </div>
        {recent.length === 0 ? (
          <div className="empty">
            아직 내역이 없어요.
            <br />
            지금까지 뱅크샐러드에 쌓인 내역부터 가져와 볼까요?
            <br />
            <button className="btn primary" style={{ marginTop: 12 }} onClick={() => setImporting(true)}>
              <FileSpreadsheet size={16} /> 뱅크샐러드 내역 가져오기
            </button>
          </div>
        ) : (
          <div className="list">
            {recent.map((t) => (
              <TxRow key={t.id} t={t} />
            ))}
          </div>
        )}
      </div>

      {(openLoans.length > 0 || cur.repayment > 0) && (
        <button className="card loan-mini" onClick={() => goto('loans')}>
          <div>
            <span className="eyebrow">대출 상환 · 지출과 별도</span>
            <div className="loan-mini-amount tabular">
              ₩ {formatKRWBare(cur.repayment || loanDue.reduce((a, r) => a + r.amount, 0))}
              {!cur.repayment && loanDue.length > 0 && <small> 예정</small>}
            </div>
            <div className="muted small" style={{ margin: 0 }}>
              원금 {formatMan(cur.repayPrincipal || loanDue.reduce((a, r) => a + r.principal, 0))} · 이자{' '}
              {formatMan(cur.repayInterest || loanDue.reduce((a, r) => a + r.interest, 0))}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <span className="eyebrow">남은 대출</span>
            <div className="tabular" style={{ fontWeight: 700 }}>{formatMan(loanBalance)}</div>
            <ArrowRight size={14} />
          </div>
        </button>
      )}

      {upcoming.length > 0 && month === monthKey() && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="eyebrow">다가오는 결제 · 통장에서 나갈 돈</span>
            {openMore && cards.length > 0 && (
              <button className="link-btn" onClick={() => openMore('cards')}>
                카드 <ArrowRight size={14} />
              </button>
            )}
          </div>
          {upcoming.slice(0, 6).map((u, i) => (
            <div key={i} className="cut-row">
              <span className="muted" style={{ width: 48 }}>
                {u.date.getMonth() + 1}/{u.date.getDate()}
              </span>
              <span className="cut-name">
                {u.label}
                <small className="muted"> · {u.kind === 'card' ? '카드값' : u.kind === 'loan' ? '대출' : '자동이체'}{u.detail ? ` · ${u.detail}` : ''}</small>
              </span>
              <b className="tabular">{formatMan(u.amount)}</b>
            </div>
          ))}
          <div className="metric" style={{ marginTop: 6 }}>
            <span>합계{instLeft > 0 ? ` · 남은 할부금 ${formatMan(instLeft)}` : ''}</span>
            <strong>{formatMan(upcoming.reduce((a, u) => a + u.amount, 0))}원</strong>
          </div>
        </div>
      )}

      {insights.length > 0 && (
        <div className="section">
          <div className="dash-section-title">
            <h2 className="serif">이번 달 피드백</h2>
            <button className="link-btn" onClick={() => goto('feedback')}>
              전체 보기 <ArrowRight size={14} />
            </button>
          </div>
          <div className="insight-list">
            {insights.slice(0, 3).map((i, k) => (
              <InsightCard key={k} insight={i} />
            ))}
          </div>
        </div>
      )}

      {importing && <ExcelImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}
