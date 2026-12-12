import { useMemo, useState } from 'react';
import { Plus, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { refreshRates, useLedger } from '../data';
import { BASE_INDEX_LABEL, LoanSummary, METHOD_LABEL, RATE_TYPE_LABEL, buildSchedule } from '../lib/loanSchedule';
import { Loan, Transaction } from '../types';
import { formatKRWBare, formatMan, monthKey } from '../utils';
import { LoanForm } from './LoanForm';
import { LoanDetail } from './LoanDetail';

export function useLoanSummaries(): { loan: Loan; s: LoanSummary }[] {
  const { loans, baseRates, overrides, prepayments } = useLedger();
  return useMemo(
    () =>
      loans.map((loan) => ({
        loan,
        s: buildSchedule(
          loan,
          baseRates,
          overrides.filter((o) => o.loan_id === loan.id),
          prepayments.filter((p) => p.loan_id === loan.id),
        ),
      })),
    [loans, baseRates, overrides, prepayments],
  );
}

/** 대출 상환처럼 보이는데 아직 지출로 잡혀 있는 거래 */
export function looksLikeRepayment(t: Transaction, items: { loan: Loan; s: LoanSummary }[]): { loan: Loan; principal: number; interest: number } | null {
  if (t.kind !== 'expense') return null;
  const text = `${t.merchant} ${t.minor ?? ''} ${t.raw ?? ''}`;
  const d = t.occurred_at.slice(0, 10);
  for (const { loan, s } of items) {
    for (const r of s.rows) {
      const days = Math.abs(new Date(r.date).getTime() - new Date(d).getTime()) / 86400_000;
      if (days > 5) continue;
      const amountMatch = Math.abs(r.payment - t.amount) <= Math.max(1000, r.payment * 0.02);
      const lenderMatch = !!loan.lender && text.includes(loan.lender.replace(/은행$/, ''));
      if (amountMatch && (lenderMatch || /대출|원리금|이자|상환/.test(text) || t.minor === '대출이자')) {
        // 실제 납부액 기준으로 이자 비율 맞추기
        const interest = Math.min(t.amount, Math.round((r.interest / r.payment) * t.amount));
        return { loan, principal: t.amount - interest, interest };
      }
    }
  }
  return null;
}

export function Loans() {
  const { loans, baseRates, transactions } = useLedger();
  const items = useLoanSummaries();
  const [editing, setEditing] = useState<Loan | null | 'new'>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const open = items.filter((i) => !i.loan.closed);
  const totalBalance = open.reduce((a, i) => a + i.s.balance, 0);
  const totalPrincipal = open.reduce((a, i) => a + i.loan.principal, 0);
  const month = monthKey();
  const due = open.filter((i) => !i.loan.payroll_deduction).flatMap((i) => i.s.rows.filter((r) => r.date.startsWith(month)));
  const dueP = due.reduce((a, r) => a + r.principal, 0);
  const dueI = due.reduce((a, r) => a + r.interest, 0);
  const avgRate = totalBalance ? open.reduce((a, i) => a + i.s.currentRate * i.s.balance, 0) / totalBalance : 0;
  const remainingInterest = open.reduce((a, i) => a + i.s.remainingInterest, 0);

  const latest = (code: string) =>
    baseRates.filter((r) => r.index_code === code).sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0];
  const cofix = latest('cofix_new');
  const cd = latest('cd91');

  const pending = transactions
    .filter((t) => t.kind === 'expense' && !t.business)
    .map((t) => ({ t, m: looksLikeRepayment(t, open.filter((i) => !i.loan.payroll_deduction)) }))
    .filter((x) => x.m);

  const doRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshRates();
    } catch {
      alert('기준금리를 불러오지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      setRefreshing(false);
    }
  };

  const detailItem = items.find((i) => i.loan.id === detail);

  return (
    <div className="screen">
      <div className="screen-header">
        <h1 className="serif">대출</h1>
        <button className="btn primary" onClick={() => setEditing('new')}>
          <Plus size={16} /> 대출 추가
        </button>
      </div>

      {loans.length > 0 && (
        <div className="dash-hero" style={{ paddingTop: 0 }}>
          <span className="dash-net-label">남은 대출 원금 · Balance</span>
          <h1 className="dash-net">
            <span className="currency-mark">₩</span>
            {formatKRWBare(totalBalance)}
          </h1>
          <div className="dash-delta">
            빌린 돈 {formatMan(totalPrincipal)}원 중 <b>{totalPrincipal ? Math.round((1 - totalBalance / totalPrincipal) * 100) : 0}%</b> 갚았어요
          </div>
        </div>
      )}

      {loans.length > 0 && (
        <div className="dash-split">
          <div className="dash-split-cell">
            <span className="eyebrow">이번 달 상환</span>
            <span className="dash-split-amount">₩ {formatKRWBare(dueP + dueI)}</span>
            <span className="muted small" style={{ margin: 0 }}>
              원금 {formatMan(dueP)} · 이자 {formatMan(dueI)}
            </span>
          </div>
          <div className="dash-split-divider" />
          <div className="dash-split-cell right">
            <span className="eyebrow">평균 금리</span>
            <span className="dash-split-amount">{avgRate.toFixed(2)}%</span>
            <span className="muted small" style={{ margin: 0 }}>
              앞으로 낼 이자 {formatMan(remainingInterest)}
            </span>
          </div>
        </div>
      )}

      {pending.length > 0 && (
        <div className="insight tip" style={{ marginBottom: 14 }}>
          <div>
            <div className="insight-title">대출 상환으로 보이는 지출 {pending.length}건</div>
            <div className="insight-body">
              상환은 지출이 아니에요. 대출을 열어 <b>"지출로 잡힌 상환 정리"</b>를 누르면 원금·이자로 나눠 옮겨요.
            </div>
          </div>
        </div>
      )}

      {loans.length === 0 ? (
        <div className="empty">
          등록된 대출이 없어요.
          <br />
          대출을 추가하면 남은 원금, 회차별 상환액, 금리 변동을 자동으로 계산해요.
        </div>
      ) : (
        <div className="list" style={{ gap: 10 }}>
          {items.map(({ loan, s }) => (
            <button key={loan.id} className="loan-card" onClick={() => setDetail(loan.id)}>
              <div className="loan-card-top">
                <div>
                  <div className="item-title">
                    {loan.name}
                    {loan.closed && <span className="badge">완납</span>}
                    {loan.payroll_deduction && <span className="badge">급여 공제</span>}
                  </div>
                  <div className="item-meta">
                    {loan.lender ?? ''} · {RATE_TYPE_LABEL[loan.rate_type]} · {METHOD_LABEL[loan.method]}
                    {loan.pay_interval_months > 1 ? ` · ${loan.pay_interval_months}개월마다` : ''}
                  </div>
                </div>
                <div className="loan-rate">
                  {s.currentRate.toFixed(2)}%
                  {s.nextReset && s.nextReset.delta !== 0 && (
                    <span className={s.nextReset.delta > 0 ? 'neg' : 'pos'}>
                      {s.nextReset.delta > 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                      {Math.abs(s.nextReset.delta).toFixed(2)}
                    </span>
                  )}
                </div>
              </div>
              <div className="bar" style={{ margin: '10px 0 6px' }}>
                <div className="bar-fill" style={{ width: `${s.progress * 100}%`, background: 'var(--pos)' }} />
              </div>
              <div className="loan-card-bottom">
                <span>
                  남은 원금 <b className="tabular">{formatMan(s.balance)}</b> / {formatMan(loan.principal)}
                </span>
                {s.next && (
                  <span className="muted">
                    다음 {s.next.date.slice(5).replace('-', '/')} · <b className="tabular">{formatMan(s.next.payment)}</b>
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="eyebrow">시장 기준금리 (자동 갱신)</span>
          <button className="link-btn" onClick={doRefresh} disabled={refreshing}>
            <RefreshCw size={13} className={refreshing ? 'spin-icon' : undefined} /> {refreshing ? '불러오는 중' : '새로고침'}
          </button>
        </div>
        {[
          ['cofix_new', cofix],
          ['cd91', cd],
          ['cofix_balance', latest('cofix_balance')],
          ['cofix_new_balance', latest('cofix_new_balance')],
          ['pubfund', latest('pubfund')],
        ].map(([code, r]) =>
          r && typeof r !== 'string' ? (
            <div key={code as string} className="cut-row">
              <span className="cut-name">{BASE_INDEX_LABEL[code as keyof typeof BASE_INDEX_LABEL]}</span>
              <span className="muted small" style={{ margin: 0 }}>
                {r.effective_date} {r.ref_period ? `(${r.ref_period}분)` : ''}
              </span>
              <b className="tabular">{Number(r.rate).toFixed(2)}%</b>
            </div>
          ) : null,
        )}
        <p className="muted small">
          COFIX는 매월 15일경(은행연합회), CD는 영업일마다(한국은행) 자동으로 들어와요. 공자기금 금리는 분기마다 재정경제부 공지를 보고 대출 상세에서 넣어요. 변동금리 대출은 <b>변동 주기가 돌아오는 날</b>의 최신 기준금리 + 가산금리로 다시 계산돼요.
        </p>
      </div>

      {editing && <LoanForm loan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {detailItem && (
        <LoanDetail
          loan={detailItem.loan}
          s={detailItem.s}
          pending={pending.filter((p) => p.m!.loan.id === detailItem.loan.id).map((p) => ({ t: p.t, ...p.m! }))}
          onEdit={() => {
            setEditing(detailItem.loan);
            setDetail(null);
          }}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
