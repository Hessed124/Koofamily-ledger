import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useLedger } from '../data';
import { buildInsights, sortedEntries, summarize } from '../insights';
import { colorOf } from '../../supabase/functions/_shared/categories.ts';
import { formatKRWBare, formatMan, monthKey, shiftMonth, txMonth } from '../utils';
import { DonutChart } from './DonutChart';
import { MonthNav, ScreenProps } from './MonthNav';
import { InsightCard } from './Feedback';
import { useLoanSummaries } from './Loans';
import { TxRow } from './Transactions';
import { ExcelImportModal } from './ExcelImportModal';
import { FileSpreadsheet } from 'lucide-react';

export function Dashboard({ month, setMonth, goto }: ScreenProps) {
  const { transactions, budgets, members } = useLedger();
  const [hover, setHover] = useState<number | null>(null);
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
    () => buildInsights(transactions, month, budgets, members, new Date(), loanItems),
    [transactions, month, budgets, members, loanItems],
  );
  const openLoans = loanItems.filter((i) => !i.loan.closed);
  const loanBalance = openLoans.reduce((a, i) => a + i.s.balance, 0);
  const loanDue = openLoans.flatMap((i) => i.s.rows.filter((r) => r.date.startsWith(month)));

  const segments = sortedEntries(cur.byMajor).map(([label, value]) => ({ label, value, color: colorOf(label) }));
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

      {(openLoans.length > 0 || cur.repayment > 0) && (
        <button className="card loan-mini" onClick={() => goto('loans')}>
          <div>
            <span className="eyebrow">대출 상환 · 지출과 별도</span>
            <div className="loan-mini-amount tabular">
              ₩ {formatKRWBare(cur.repayment || loanDue.reduce((a, r) => a + r.payment, 0))}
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
              <li
                key={s.label}
                className={hover === i ? 'active' : hover !== null ? 'dimmed' : ''}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              >
                <span className="legend-dot" style={{ background: s.color }} />
                <span className="legend-name">{s.label}</span>
                <span className="legend-pct">{Math.round((s.value / cur.expense) * 100)}%</span>
                <span className="legend-amount tabular">{formatKRWBare(s.value)}</span>
              </li>
            ))}
          </ul>
        </div>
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
      {importing && <ExcelImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}
