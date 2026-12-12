// 지난달 정리 · 1년 결산
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fetchRange, useLedger } from '../data';
import { MonthSummary, buildInsights, cutCandidates, sortedEntries, summarize } from '../insights';
import { colorOf } from '../../supabase/functions/_shared/categories.ts';
import { performance } from '../lib/cards';
import { Transaction } from '../types';
import { formatKRWBare, formatMan, monthKey, monthLabel, shiftMonth, txMonth } from '../utils';
import { InsightCard } from './Feedback';
import { MonthNav } from './MonthNav';
import { useLoanSummaries } from './Loans';
import { balanceAt } from '../lib/loanStatus';

function Totals({ s }: { s: MonthSummary }) {
  const saveRate = s.income > 0 ? (s.net + s.repayPrincipal) / s.income : null;
  return (
    <div className="card">
      <div className="metric">
        <span>들어온 돈</span>
        <strong className="pos">{formatMan(s.income)}</strong>
      </div>
      <div className="metric sub">
        <span>정기 {formatMan(s.incomeRegular)} · 비정기 {formatMan(s.incomeIrregular)}</span>
        <span>{s.business.count ? `사업소득 ${formatMan(s.business.toHousehold)} 포함` : ''}</span>
      </div>
      <div className="metric">
        <span>쓴 돈 (고정 {formatMan(s.fixed)} · 변동 {formatMan(s.variable)})</span>
        <strong className="neg">{formatMan(s.expense)}</strong>
      </div>
      {s.repayment > 0 && (
        <div className="metric">
          <span>대출 상환 (원금 {formatMan(s.repayPrincipal)} · 이자 {formatMan(s.repayInterest)})</span>
          <strong>{formatMan(s.repayment)}</strong>
        </div>
      )}
      <div className="metric">
        <span>
          <b>남은 돈</b>
        </span>
        <strong className={s.net >= 0 ? 'pos' : 'neg'}>{formatMan(s.net)}</strong>
      </div>
      {saveRate !== null && (
        <div className="metric">
          <span>저축률 (원금 상환 포함)</span>
          <strong>{Math.round(saveRate * 100)}%</strong>
        </div>
      )}
    </div>
  );
}

export function MonthReview() {
  const { transactions, budgets, members, cards, cardUsage } = useLedger();
  const [month, setMonth] = useState(shiftMonth(monthKey(), -1));
  const loanItems = useLoanSummaries();
  const s = useMemo(() => summarize(transactions, month), [transactions, month]);
  const prev = useMemo(() => summarize(transactions, shiftMonth(month, -1)), [transactions, month]);
  const insights = useMemo(
    () => buildInsights(transactions, month, budgets, members, new Date(), loanItems).slice(0, 4),
    [transactions, month, budgets, members, loanItems],
  );
  const cuts = useMemo(() => cutCandidates(transactions, month).filter((c) => c.over > 0), [transactions, month]);
  const changes = useMemo(() => {
    const keys = new Set([...s.byMajor.keys(), ...prev.byMajor.keys()]);
    return [...keys]
      .map((k) => ({ major: k, cur: s.byMajor.get(k) ?? 0, prev: prev.byMajor.get(k) ?? 0 }))
      .map((x) => ({ ...x, diff: x.cur - x.prev }))
      .filter((x) => Math.abs(x.diff) >= 30_000)
      .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
      .slice(0, 5);
  }, [s, prev]);
  const merchants = [...s.byMerchant.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 5);
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of transactions)
      if (txMonth(t.occurred_at) === month && t.kind === 'expense') for (const g of t.tags ?? []) m.set(g, (m.get(g) ?? 0) + t.amount);
    return sortedEntries(m);
  }, [transactions, month]);
  const isLast = month === shiftMonth(monthKey(), -1);
  const perf = isLast ? performance(cards, cardUsage.lastMonth) : [];

  return (
    <div className="sub-screen">
      <h2 className="serif">한 달 정리</h2>
      <MonthNav month={month} setMonth={setMonth} />
      {s.count === 0 && s.income === 0 ? (
        <div className="empty">이 달의 내역이 없어요.</div>
      ) : (
        <>
          <Totals s={s} />

          {changes.length > 0 && (
            <div className="card">
              <span className="eyebrow">{monthLabel(shiftMonth(month, -1))}보다</span>
              {changes.map((c) => (
                <div key={c.major} className="cut-row">
                  <span className="cat-dot small" style={{ background: colorOf(c.major) }} />
                  <span className="cut-name">{c.major}</span>
                  <span className="muted small" style={{ margin: 0 }}>
                    {formatMan(c.prev)} → {formatMan(c.cur)}
                  </span>
                  <b className={c.diff > 0 ? 'neg' : 'pos'}>
                    {c.diff > 0 ? '+' : ''}
                    {formatMan(c.diff)}
                  </b>
                </div>
              ))}
            </div>
          )}

          {budgets.length > 0 && (
            <div className="card">
              <span className="eyebrow">예산 결과</span>
              {budgets.map((b) => {
                const used = s.byMajor.get(b.major) ?? 0;
                return (
                  <div key={b.major} className="cut-row">
                    <span className="cut-name">{b.major}</span>
                    <span className="muted small" style={{ margin: 0 }}>
                      {formatMan(used)} / {formatMan(b.monthly_amount)}
                    </span>
                    <b className={used > b.monthly_amount ? 'neg' : 'pos'}>{used > b.monthly_amount ? '초과' : '지킴'}</b>
                  </div>
                );
              })}
            </div>
          )}

          <div className="card">
            <span className="eyebrow">많이 쓴 곳</span>
            {merchants.map(([m, v]) => (
              <div key={m} className="cut-row">
                <span className="cut-name">{m}</span>
                <span className="muted small" style={{ margin: 0 }}>
                  {v.count}번
                </span>
                <b className="tabular">{formatMan(v.amount)}</b>
              </div>
            ))}
          </div>

          {perf.length > 0 && (
            <div className="card">
              <span className="eyebrow">카드 실적 (숨김 포함)</span>
              {perf.map((p) => (
                <div key={p.card.id} className="cut-row">
                  <span className="cut-name">{p.card.name}</span>
                  <span className="muted small" style={{ margin: 0 }}>
                    {formatMan(p.used)} / {formatMan(p.target)}
                  </span>
                  <b className={p.pct >= 1 ? 'pos' : 'neg'}>{p.pct >= 1 ? '달성' : '미달'}</b>
                </div>
              ))}
            </div>
          )}

          {tags.length > 0 && (
            <div className="card">
              <span className="eyebrow">태그</span>
              {tags.map(([g, v]) => (
                <div key={g} className="cut-row">
                  <span className="cut-name">#{g}</span>
                  <b className="tabular">{formatMan(v)}</b>
                </div>
              ))}
            </div>
          )}

          {insights.length > 0 && (
            <>
              <h3 className="section-title">짚어볼 것</h3>
              {insights.map((i, n) => (
                <InsightCard key={n} insight={i} />
              ))}
            </>
          )}

          {cuts.length > 0 && (
            <div className="card">
              <span className="eyebrow">다음 달엔 이것부터</span>
              {cuts.slice(0, 3).map((c) => (
                <div key={c.major} className="cut-row">
                  <span className="cut-name">{c.major}</span>
                  <span className="muted small" style={{ margin: 0 }}>
                    평소보다 +{formatMan(c.over)}
                  </span>
                  <b className="tabular">{formatMan(c.amount)}</b>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function YearReview() {
  const { household, loans, transactions, loanBalances, prepayments } = useLedger();
  const loanItems = useLoanSummaries();
  const [year, setYear] = useState(new Date().getMonth() < 1 ? new Date().getFullYear() - 1 : new Date().getFullYear());
  const [rows, setRows] = useState<Transaction[] | null>(null);
  const [prevRows, setPrevRows] = useState<Transaction[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!household) return;
    let alive = true;
    setRows(null);
    setError(null);
    const iso = (y: number) => new Date(`${y}-01-01T00:00:00`).toISOString();
    Promise.all([fetchRange(household.id, iso(year), iso(year + 1)), fetchRange(household.id, iso(year - 1), iso(year))])
      .then(([a, b]) => {
        if (!alive) return;
        setRows(a.filter((t) => !t.private));
        setPrevRows(b.filter((t) => !t.private));
      })
      .catch(() => {
        if (!alive) return;
        // 서버에 못 붙으면 폰에 있는 내역으로라도 보여준다
        setError('서버에서 1년 치를 못 불러와서, 폰에 있는 최근 내역만으로 계산했어요.');
        setRows(transactions.filter((t) => t.occurred_at.startsWith(String(year))));
        setPrevRows(transactions.filter((t) => t.occurred_at.startsWith(String(year - 1))));
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [household, year]);

  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`), [year]);
  const sums = useMemo(() => (rows ? months.map((m) => summarize(rows, m)) : []), [rows, months]);
  const prevTotal = useMemo(() => {
    if (!prevRows) return null;
    const ss = months.map((m) => summarize(prevRows, `${year - 1}${m.slice(4)}`));
    return { income: ss.reduce((a, s) => a + s.income, 0), expense: ss.reduce((a, s) => a + s.expense, 0) };
  }, [prevRows, months, year]);

  const total = useMemo(() => {
    const t = { income: 0, expense: 0, fixed: 0, repayment: 0, principal: 0, interest: 0, net: 0, irregular: 0, bizNet: 0, bizRevenue: 0, bizToHome: 0 };
    const byMajor = new Map<string, number>();
    const byMerchant = new Map<string, number>();
    for (const s of sums) {
      t.income += s.income;
      t.expense += s.expense;
      t.fixed += s.fixed;
      t.repayment += s.repayment;
      t.principal += s.repayPrincipal;
      t.interest += s.repayInterest;
      t.net += s.net;
      t.irregular += s.incomeIrregular;
      t.bizNet += s.business.net;
      t.bizRevenue += s.business.revenue;
      t.bizToHome += s.business.toHousehold;
      for (const [k, v] of s.byMajor) byMajor.set(k, (byMajor.get(k) ?? 0) + v);
      for (const [k, v] of s.byMerchant) byMerchant.set(k, (byMerchant.get(k) ?? 0) + v.amount);
    }
    return { ...t, byMajor: sortedEntries(byMajor), byMerchant: sortedEntries(byMerchant).slice(0, 8) };
  }, [sums]);

  const tags = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of rows ?? []) if (t.kind === 'expense') for (const g of t.tags ?? []) m.set(g, (m.get(g) ?? 0) + t.amount);
    return sortedEntries(m).slice(0, 8);
  }, [rows]);

  // 대출 잔액 변화 (연초 → 연말 또는 오늘)
  const loanChange = useMemo(() => {
    const end = `${year}-12-31`;
    let a = 0;
    let b = 0;
    const today = new Date().toISOString().slice(0, 10);
    for (const { loan, s } of loanItems) {
      if (loan.start_date > end) continue;
      const dayBefore = `${year - 1}-12-31`;
      a += loan.start_date > dayBefore ? loan.principal : balanceAt(loan, dayBefore, s.payments, loanBalances, prepayments).balance;
      b += balanceAt(loan, end < today ? end : today, s.payments, loanBalances, prepayments).balance;
    }
    return { start: a, end: b };
  }, [loanItems, year, loanBalances, prepayments]);

  const maxBar = Math.max(1, ...sums.map((s) => Math.max(s.income, s.expense + s.repayment)));
  const saveRate = total.income > 0 ? (total.net + total.principal) / total.income : null;

  return (
    <div className="sub-screen">
      <h2 className="serif">1년 결산</h2>
      <div className="dash-monthnav">
        <span className="eyebrow">{year}년</span>
        <div className="dash-monthnav-arrows">
          <button onClick={() => setYear(year - 1)} aria-label="이전 해">
            <ChevronLeft size={18} />
          </button>
          <button onClick={() => setYear(year + 1)} aria-label="다음 해" disabled={year >= new Date().getFullYear()}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      {error && <p className="muted small">{error}</p>}
      {!rows ? (
        <p className="muted small">불러오는 중…</p>
      ) : (
        <>
          <div className="card">
            <div className="metric">
              <span>총수입</span>
              <strong className="pos">{formatMan(total.income)}</strong>
            </div>
            <div className="metric sub">
              <span>비정기 {formatMan(total.irregular)} · 사업소득 {formatMan(total.bizToHome)}</span>
              <span>{prevTotal && prevTotal.income ? `작년 ${formatMan(prevTotal.income)}` : ''}</span>
            </div>
            <div className="metric">
              <span>총지출 (고정 {formatMan(total.fixed)})</span>
              <strong className="neg">{formatMan(total.expense)}</strong>
            </div>
            {prevTotal && prevTotal.expense > 0 && (
              <div className="metric sub">
                <span>작년 {formatMan(prevTotal.expense)}</span>
                <span className={total.expense > prevTotal.expense ? 'neg' : 'pos'}>
                  {total.expense > prevTotal.expense ? '+' : ''}
                  {formatMan(total.expense - prevTotal.expense)}
                </span>
              </div>
            )}
            {total.repayment > 0 && (
              <div className="metric">
                <span>대출 상환 (원금 {formatMan(total.principal)} · 이자 {formatMan(total.interest)})</span>
                <strong>{formatMan(total.repayment)}</strong>
              </div>
            )}
            <div className="metric">
              <span>
                <b>남은 돈</b>
              </span>
              <strong className={total.net >= 0 ? 'pos' : 'neg'}>{formatMan(total.net)}</strong>
            </div>
            {saveRate !== null && (
              <div className="metric">
                <span>저축률 (원금 상환 포함)</span>
                <strong>{Math.round(saveRate * 100)}%</strong>
              </div>
            )}
          </div>

          <div className="card">
            <span className="eyebrow">월별 (초록 수입 · 주황 지출+상환)</span>
            <div className="year-bars">
              {sums.map((s, i) => (
                <div key={i} className="year-bar">
                  <div className="year-bar-pair">
                    <div style={{ height: `${(s.income / maxBar) * 100}%`, background: 'var(--pos)' }} />
                    <div style={{ height: `${((s.expense + s.repayment) / maxBar) * 100}%`, background: 'var(--accent)' }} />
                  </div>
                  <span>{i + 1}</span>
                </div>
              ))}
            </div>
          </div>

          {(loans.length > 0 || total.principal > 0) && (
            <div className="card">
              <span className="eyebrow">대출</span>
              <div className="metric">
                <span>남은 원금</span>
                <strong>
                  {formatMan(loanChange.start)} → {formatMan(loanChange.end)}
                </strong>
              </div>
              <div className="metric">
                <span>올해 갚은 원금</span>
                <strong className="pos">{formatMan(Math.max(0, loanChange.start - loanChange.end))}</strong>
              </div>
            </div>
          )}

          {total.bizRevenue > 0 && (
            <div className="card">
              <span className="eyebrow">사업</span>
              <div className="metric">
                <span>매출</span>
                <strong>{formatMan(total.bizRevenue)}</strong>
              </div>
              <div className="metric">
                <span>순이익</span>
                <strong>{formatMan(total.bizNet)}</strong>
              </div>
              <div className="metric">
                <span>가정으로</span>
                <strong className="pos">{formatMan(total.bizToHome)}</strong>
              </div>
            </div>
          )}

          <div className="card">
            <span className="eyebrow">카테고리별 1년</span>
            {total.byMajor.slice(0, 10).map(([m, v]) => (
              <div key={m} className="cut-row">
                <span className="cat-dot small" style={{ background: colorOf(m) }} />
                <span className="cut-name">{m}</span>
                <span className="muted small" style={{ margin: 0 }}>
                  월 {formatMan(Math.round(v / 12))}
                </span>
                <b className="tabular">{formatMan(v)}</b>
              </div>
            ))}
          </div>

          <div className="card">
            <span className="eyebrow">가장 많이 쓴 곳</span>
            {total.byMerchant.map(([m, v]) => (
              <div key={m} className="cut-row">
                <span className="cut-name">{m}</span>
                <b className="tabular">{formatKRWBare(v)}</b>
              </div>
            ))}
          </div>

          {tags.length > 0 && (
            <div className="card">
              <span className="eyebrow">올해의 태그</span>
              {tags.map(([g, v]) => (
                <div key={g} className="cut-row">
                  <span className="cut-name">#{g}</span>
                  <b className="tabular">{formatMan(v)}</b>
                </div>
              ))}
            </div>
          )}
          <p className="muted small">숨김(용돈) 지출은 "용돈 지급"으로만 들어가 있어요.</p>
        </>
      )}
    </div>
  );
}
