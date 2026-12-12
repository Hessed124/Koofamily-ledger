import { useMemo, useState } from 'react';
import { Plus, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { refreshRates, useLedger } from '../data';
import { BASE_INDEX_LABEL, METHOD_LABEL, RATE_TYPE_LABEL } from '../lib/loanSchedule';
import { LoanStatus, estimateSplit, loanStatus, localYmd } from '../lib/loanStatus';
import { Loan, Transaction } from '../types';
import { formatKRWBare, formatMan, monthKey } from '../utils';
import { LoanForm } from './LoanForm';
import { LoanDetail } from './LoanDetail';
import { LinkRepaymentsCard } from './LinkRepayments';

/** 대출별 현재 상태. 사업용 대출은 가계부 계산에서 빼고, 대출 탭에서만 includeBusiness 로 받는다 */
export function useLoanSummaries(includeBusiness = false): { loan: Loan; s: LoanStatus }[] {
  const { loans, baseRates, overrides, prepayments, loanBalances, loanTx } = useLedger();
  return useMemo(
    () =>
      loans.filter((loan) => includeBusiness || !loan.business).map((loan) => ({
        loan,
        s: loanStatus(
          loan,
          loanTx.filter((t) => t.loan_id === loan.id),
          loanBalances.filter((b) => b.loan_id === loan.id),
          prepayments.filter((p) => p.loan_id === loan.id),
          baseRates,
          overrides.filter((o) => o.loan_id === loan.id),
        ),
      })),
    [loans, baseRates, overrides, prepayments, loanBalances, loanTx, includeBusiness],
  );
}

/** 대출 상환처럼 보이는데 아직 지출로 잡혀 있는 거래 */
export function looksLikeRepayment(t: Transaction, items: { loan: Loan; s: LoanStatus }[]): { loan: Loan; principal: number; interest: number } | null {
  if (t.kind !== 'expense') return null;
  const text = `${t.merchant} ${t.minor ?? ''} ${t.raw ?? ''}`;
  const d = localYmd(t.occurred_at);
  const day = Number(d.slice(8, 10));
  for (const { loan, s } of items) {
    if (loan.closed || loan.payroll_deduction) continue;
    // 납부일 근처(±5일)인지
    const payDay = loan.pay_day || Number(loan.start_date.slice(8, 10));
    const dd = Math.min(Math.abs(day - payDay), 31 - Math.abs(day - payDay));
    if (dd > 5) continue;
    // 금액: 지난번 실제 납부액 또는 예상 납부액과 비슷한지
    const refs = [s.lastPaid?.amount, s.nextDue?.amount].filter((x): x is number => !!x);
    const amountMatch = refs.some((r) => Math.abs(r - t.amount) <= Math.max(3000, r * 0.1));
    const lenderMatch = !!loan.lender && text.includes(loan.lender.replace(/은행$/, ''));
    const nameMatch = text.includes(loan.name.slice(0, 4));
    if ((amountMatch && (lenderMatch || nameMatch || /대출|원리금|이자|상환/.test(text) || t.minor === '대출이자')) || (lenderMatch && nameMatch)) {
      const sp = estimateSplit(loan, s, t.amount, d);
      return { loan, ...sp };
    }
  }
  return null;
}

export function Loans() {
  const { loans, baseRates, transactions } = useLedger();
  const all = useLoanSummaries(true);
  const items = all.filter((i) => !i.loan.business);
  const bizItems = all.filter((i) => i.loan.business && !i.loan.closed);
  const [editing, setEditing] = useState<Loan | null | 'new'>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const open = items.filter((i) => !i.loan.closed);
  const totalBalance = open.reduce((a, i) => a + i.s.balance, 0);
  const totalPrincipal = open.reduce((a, i) => a + i.loan.principal, 0);
  const month = monthKey();
  // 이번 달: 이미 낸 상환 기록 + 아직 안 낸 다음 납부(예상)
  const paidThisMonth = open.flatMap((i) => i.s.payments.filter((t) => localYmd(t.occurred_at).slice(0, 7) === month));
  const dueRest = open
    .filter((i) => !i.loan.payroll_deduction && i.s.nextDue?.date.startsWith(month))
    .filter((i) => !i.s.payments.some((t) => localYmd(t.occurred_at).slice(0, 7) === month))
    .map((i) => i.s.nextDue!);
  const dueP = paidThisMonth.reduce((a, t) => a + (t.principal_part ?? 0), 0) + dueRest.reduce((a, r) => a + r.principal, 0);
  const dueI = paidThisMonth.reduce((a, t) => a + (t.interest_part ?? 0), 0) + dueRest.reduce((a, r) => a + r.interest, 0);
  const avgRate = totalBalance ? open.reduce((a, i) => a + i.s.currentRate * i.s.balance, 0) / totalBalance : 0;
  const remainingInterest = open.reduce((a, i) => a + i.s.remainingInterest, 0);

  const latest = (code: string) =>
    baseRates.filter((r) => r.index_code === code).sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0];
  const cofix = latest('cofix_new');
  const cd = latest('cd91');

  const pending = transactions
    .filter((t) => t.kind === 'expense' && !t.business)
    .map((t) => ({ t, m: looksLikeRepayment(t, open) }))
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

  const detailItem = all.find((i) => i.loan.id === detail);

  return (
    <div className="screen">
      <div className="screen-header">
        <h1 className="serif">대출</h1>
        <button className="btn primary" onClick={() => setEditing('new')}>
          <Plus size={16} /> 대출 추가
        </button>
      </div>

      {items.length > 0 && (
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

      {items.length > 0 && (
        <div className="dash-split">
          <div className="dash-split-cell">
            <span className="eyebrow">이번 달 상환{dueRest.length ? ' (예상 포함)' : ''}</span>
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
              앞으로 낼 이자 약 {formatMan(remainingInterest)}
            </span>
          </div>
        </div>
      )}

      <LinkRepaymentsCard items={items} />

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
          대출을 추가하고 은행 앱의 남은 원금을 적어 두면, 상환할 때마다 원금이 줄고 금리 변동을 알려줘요.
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
                    {!loan.closed && !s.anchor && s.balanceEstimated && <span className="badge neg">실제 잔액 미입력</span>}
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
                  남은 원금 <b className="tabular">{s.balanceEstimated ? '약 ' : ''}{formatMan(s.balance)}</b> / {formatMan(loan.principal)}
                </span>
                {s.nextDue ? (
                  <span className="muted">
                    다음 {s.nextDue.date.slice(5).replace('-', '/')}
                    {s.nextDue.grace ? ' · 거치(이자만)' : ''}
                    {loan.payroll_deduction ? ' · 월급에서 공제' : (
                      <>
                        {' · '}
                        <b className="tabular">{s.nextDue.estimated ? '약 ' : ''}{formatMan(s.nextDue.amount)}</b>
                      </>
                    )}
                  </span>
                ) : (
                  loan.payroll_deduction && <span className="muted">월급에서 공제</span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {bizItems.length > 0 && (
        <div className="section" style={{ marginTop: 16 }}>
          <div className="dash-section-title">
            <h2 className="serif">사업용 대출</h2>
            <span className="muted small">납부일만 · 사업 장부에서 관리</span>
          </div>
          <div className="list">
            {[...bizItems]
              .sort((a, b) => (a.s.nextDue?.date ?? '9999').localeCompare(b.s.nextDue?.date ?? '9999'))
              .map(({ loan, s }) => (
                <button key={loan.id} className="list-item" onClick={() => setDetail(loan.id)} style={{ textAlign: 'left' }}>
                  <div className="item-main">
                    <div className="item-title">{loan.name}</div>
                    <div className="item-meta">
                      {loan.lender ?? ''} · {s.currentRate.toFixed(2)}%
                      {loan.pay_interval_months > 1 ? ` · ${loan.pay_interval_months}개월마다` : ''}
                      {s.inGrace && s.graceEnd ? ` · 원금 상환 ${s.graceEnd.slice(0, 7).replace('-', '.')}부터` : ''}
                    </div>
                  </div>
                  <div className="item-amount" style={{ textAlign: 'right' }}>
                    {s.nextDue ? (
                      <>
                        <div className="tabular">{s.nextDue.date.slice(5).replace('-', '/')}</div>
                        <div className="muted small">{s.nextDue.grace ? '거치(이자만)' : '원리금'}</div>
                      </>
                    ) : (
                      <span className="muted small">{loan.start_date > localYmd(new Date().toISOString()) ? `${loan.start_date} 시작` : '-'}</span>
                    )}
                  </div>
                </button>
              ))}
          </div>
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
