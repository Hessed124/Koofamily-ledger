import { FormEvent, useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import {
  addPrepayment,
  deletePrepayment,
  deleteRateOverride,
  addPubfundRate,
  recordRepayment,
  saveRateOverride,
  useLedger,
} from '../data';
import { LoanSummary, METHOD_LABEL, RATE_TYPE_LABEL, ScheduleRow, addMonths, buildSchedule, quarterStart, ymd } from '../lib/loanSchedule';
import { Loan, Transaction } from '../types';
import { formatKRWBare, formatMan } from '../utils';
import { Modal } from './Modal';

interface Pending {
  t: Transaction;
  principal: number;
  interest: number;
}

export function LoanDetail({
  loan,
  s,
  pending,
  onEdit,
  onClose,
}: {
  loan: Loan;
  s: LoanSummary;
  pending: Pending[];
  onEdit: () => void;
  onClose: () => void;
}) {
  const { household, transactions, overrides, prepayments, baseRates, members, userId, reload } = useLedger();
  const [showAll, setShowAll] = useState(false);
  const [ovDate, setOvDate] = useState(ymd(new Date()));
  const [ovRate, setOvRate] = useState('');
  const [ppDate, setPpDate] = useState(ymd(new Date()));
  const [ppAmount, setPpAmount] = useState('');
  const [ppFee, setPpFee] = useState('');
  const [sim, setSim] = useState('');
  const [busy, setBusy] = useState(false);

  const myOverrides = overrides.filter((o) => o.loan_id === loan.id).sort((a, b) => b.effective_date.localeCompare(a.effective_date));
  const myPrepay = prepayments.filter((p) => p.loan_id === loan.id).sort((a, b) => b.paid_on.localeCompare(a.paid_on));
  const paidTx = transactions.filter((t) => t.loan_id === loan.id).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  const owner = loan.owner_user_id ?? userId;

  /** 이 회차가 상환 기록으로 남아 있는지 (±10일 안에 이 대출로 연결된 거래) */
  const recorded = (r: ScheduleRow) =>
    paidTx.some((t) => Math.abs(new Date(t.occurred_at).getTime() - new Date(r.date).getTime()) <= 10 * 86400_000);

  // 금리 변경 지점
  const rateChanges = useMemo(() => {
    const out: { date: string; rate: number; source: string }[] = [];
    let last = -1;
    for (const r of s.rows) {
      if (r.rate !== last) {
        out.push({ date: r.date, rate: r.rate, source: r.rateSource });
        last = r.rate;
      }
    }
    return out;
  }, [s.rows]);

  // 다음 변동 이후 상환액
  const afterReset = s.nextReset ? s.rows.find((r) => r.date > s.nextReset!.date && !r.grace) : null;

  // 중도상환 시뮬레이션
  const simResult = useMemo(() => {
    const amt = Number(sim.replace(/[^0-9]/g, ''));
    if (!amt || amt >= s.balance) return null;
    const after = buildSchedule(
      loan,
      baseRates,
      myOverrides,
      [...myPrepay, { id: 'sim', loan_id: loan.id, paid_on: ymd(new Date()), amount: amt, fee: 0 }],
    );
    const nextAfter = after.rows.find((r) => !r.past && !r.grace);
    return { saved: s.remainingInterest - after.remainingInterest, nextPayment: nextAfter?.payment ?? 0 };
  }, [sim, s, loan, baseRates, myOverrides, myPrepay]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      alert(err instanceof Error ? err.message : '실패했어요');
    } finally {
      setBusy(false);
    }
  };

  const addOverride = (e: FormEvent) => {
    e.preventDefault();
    const r = Number(ovRate);
    if (!r) return;
    run(async () => {
      await saveRateOverride(loan.id, ovDate, r);
      setOvRate('');
    });
  };

  const addPrepay = (e: FormEvent) => {
    e.preventDefault();
    const a = Number(ppAmount.replace(/[^0-9]/g, ''));
    if (!a) return;
    run(async () => {
      await addPrepayment(loan.id, ppDate, a, Number(ppFee.replace(/[^0-9]/g, '')) || 0);
      setPpAmount('');
      setPpFee('');
    });
  };

  const record = (r: ScheduleRow) =>
    run(() => recordRepayment(household!.id, loan, { date: r.date, principal: r.principal, interest: r.interest, owner }));

  const convertAll = () =>
    run(async () => {
      for (const p of pending) {
        await recordRepayment(household!.id, loan, {
          date: p.t.occurred_at.slice(0, 10),
          principal: p.principal,
          interest: p.interest,
          owner: p.t.owner_user_id,
          existingTxId: p.t.id,
        });
      }
    });

  const upcoming = s.rows.filter((r) => !r.past);
  // 급여 공제 대출은 통장에서 나가지 않으니 '상환 기록 없음'을 묻지 않는다
  const due = loan.payroll_deduction ? [] : s.rows.filter((r) => r.past && !recorded(r)).slice(-3);
  // 공자기금 금리: 다음 분기 금리가 아직 없으면 입력 칸을 보여준다
  const nextQ = addMonths(quarterStart(ymd(new Date())), 3);
  const hasNextQ = baseRates.some((r) => r.index_code === 'pubfund' && r.effective_date >= nextQ);
  const hasThisQ = baseRates.some((r) => r.index_code === 'pubfund' && r.effective_date === quarterStart(ymd(new Date())));
  const [qRate, setQRate] = useState('');
  const [qMsg, setQMsg] = useState<string | null>(null);
  const saveQ = async (e: FormEvent) => {
    e.preventDefault();
    const v = Number(qRate);
    if (!v) return;
    try {
      await addPubfundRate(hasThisQ ? nextQ : quarterStart(ymd(new Date())), v);
      setQRate('');
      setQMsg('저장했어요. 금리와 상환액이 다시 계산돼요.');
      await reload();
    } catch (err) {
      setQMsg(err instanceof Error ? err.message : '저장 실패');
    }
  };
  const list = showAll ? s.rows : [...s.rows.filter((r) => r.past).slice(-3), ...upcoming.slice(0, 12)];
  const ownerName = loan.owner_user_id ? members.find((m) => m.user_id === loan.owner_user_id)?.display_name : '공동';

  return (
    <Modal title={loan.name} onClose={onClose}>
      <div className="form">
        <div className="loan-detail-head">
          <div>
            <span className="eyebrow">남은 원금</span>
            <div className="loan-big tabular">₩ {formatKRWBare(s.balance)}</div>
            <div className="muted small" style={{ margin: 0 }}>
              {loan.lender ?? ''} · {ownerName} · {RATE_TYPE_LABEL[loan.rate_type]} · {METHOD_LABEL[loan.method]} ·{' '}
              {loan.pay_interval_months === 1 ? '매월' : `${loan.pay_interval_months}개월마다`} 납부
            </div>
          </div>
          <button className="btn" onClick={onEdit}>
            <Pencil size={14} /> 수정
          </button>
        </div>

        <div className="bar">
          <div className="bar-fill" style={{ width: `${s.progress * 100}%`, background: 'var(--pos)' }} />
        </div>
        <div className="metric">
          <span>빌린 돈 {formatMan(loan.principal)} · 갚은 원금</span>
          <strong>
            {formatMan(s.paidPrincipal)} ({Math.round(s.progress * 100)}%)
          </strong>
        </div>
        <div className="metric">
          <span>낸 이자 / 앞으로 낼 이자</span>
          <strong>
            {formatMan(s.paidInterest)} / {formatMan(s.remainingInterest)}
          </strong>
        </div>
        <div className="metric">
          <span>기간</span>
          <strong>
            {loan.start_date} ~ {s.endDate}
            {loan.grace_months ? ` (거치 ${loan.grace_months}개월)` : ''}
          </strong>
        </div>

        {/* 금리 */}
        <div className="card" style={{ margin: 0 }}>
          <span className="eyebrow">금리</span>
          <div className="loan-big" style={{ fontSize: 26 }}>
            {s.currentRate.toFixed(2)}%
          </div>
          <div className="muted small" style={{ margin: 0 }}>
            {s.currentRateSource}
          </div>
          {loan.base_index === 'pubfund' && (!hasThisQ || !hasNextQ) && (
            <form onSubmit={saveQ} className="form-row" style={{ marginTop: 10, alignItems: 'flex-end' }}>
              <label>
                {hasThisQ ? `다음 분기(${nextQ.slice(0, 7)}~)` : `이번 분기(${quarterStart(ymd(new Date())).slice(0, 7)}~)`} 공자기금 금리 %
                <input inputMode="decimal" value={qRate} onChange={(e) => setQRate(e.target.value)} placeholder="재정경제부 공지의 대출금리" />
              </label>
              <button className="btn" type="submit" disabled={!qRate}>
                저장
              </button>
            </form>
          )}
          {loan.base_index === 'pubfund' && (!hasThisQ || !hasNextQ) && (
            <p className="muted small" style={{ margin: '6px 0 0' }}>
              분기 시작 전날쯤 재정경제부 공지 「○분기 적용 공공자금관리기금 금리 공지」 붙임2(07.1.1. 이후 사업)의 <b>대출</b> 금리를 넣어 주세요. 한 번 넣으면 이 금리를 쓰는 대출 모두에 적용돼요.
              {qMsg && <><br />{qMsg}</>}
            </p>
          )}
          {s.nextReset && (
            <div className={`insight ${s.nextReset.delta > 0 ? 'warn' : s.nextReset.delta < 0 ? 'good' : 'info'}`} style={{ marginTop: 10 }}>
              <div>
                <div className="insight-title">
                  다음 변동 {s.nextReset.date} → 예상 {s.nextReset.rate.toFixed(2)}%
                  {s.nextReset.delta !== 0 && ` (${s.nextReset.delta > 0 ? '+' : ''}${s.nextReset.delta.toFixed(2)}%p)`}
                </div>
                <div className="insight-body">
                  {s.nextReset.baseLabel} {s.nextReset.base.toFixed(2)}% + 가산 {Number(loan.spread ?? 0).toFixed(2)}%.
                  {afterReset && s.next && s.nextReset.delta !== 0 && afterReset.payment !== s.next.payment && !s.next.grace && (
                    <>
                      {' '}
                      회차당 상환액 {formatMan(s.next.payment)} → <b>{formatMan(afterReset.payment)}원</b> 예상.
                    </>
                  )}{' '}
                  기준금리가 새로 공시되면 자동으로 다시 계산돼요.
                </div>
              </div>
            </div>
          )}
          {rateChanges.length > 1 && (
            <details className="raw-box" style={{ marginTop: 8 }}>
              <summary>금리 변경 이력 ({rateChanges.length})</summary>
              {rateChanges.map((c) => (
                <div key={c.date} className="cut-row" style={{ fontSize: 12.5 }}>
                  <span className="muted" style={{ width: 84 }}>{c.date}</span>
                  <span className="cut-name">{c.source}</span>
                  <b className="tabular">{c.rate.toFixed(2)}%</b>
                </div>
              ))}
            </details>
          )}
          <form onSubmit={addOverride} className="inline-form">
            <span className="field-label">은행에서 금리 변경 안내를 받았다면</span>
            <div className="form-row">
              <input type="date" value={ovDate} onChange={(e) => setOvDate(e.target.value)} />
              <input inputMode="decimal" value={ovRate} onChange={(e) => setOvRate(e.target.value)} placeholder="적용 금리 %" />
              <button className="btn" disabled={busy || !ovRate}>
                저장
              </button>
            </div>
          </form>
          {myOverrides.map((o) => (
            <div key={o.effective_date} className="cut-row" style={{ fontSize: 13 }}>
              <span className="cut-name">{o.effective_date}부터 은행 안내 금리</span>
              <b className="tabular">{Number(o.rate).toFixed(2)}%</b>
              <button className="icon-btn" onClick={() => run(() => deleteRateOverride(loan.id, o.effective_date))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        {/* 상환 기록 */}
        <div className="card" style={{ margin: 0 }}>
          <span className="eyebrow">상환 기록 · 지출과 따로 관리돼요</span>
          {pending.length > 0 && (
            <div className="insight tip" style={{ margin: '8px 0' }}>
              <div style={{ flex: 1 }}>
                <div className="insight-title">지출로 잡힌 상환 {pending.length}건</div>
                <div className="insight-body">
                  {pending
                    .slice(0, 3)
                    .map((p) => `${p.t.occurred_at.slice(5, 10)} ${formatMan(p.t.amount)}원`)
                    .join(', ')}
                  {pending.length > 3 ? ' 외' : ''}
                </div>
                <button className="btn primary" style={{ marginTop: 8 }} onClick={convertAll} disabled={busy}>
                  지출로 잡힌 상환 정리 (원금·이자로 나누기)
                </button>
              </div>
            </div>
          )}
          {due.map((r) => (
            <div key={r.no} className="cut-row">
              <span className="cut-name">
                {r.no}회차 {r.date} 납부 기록 없음
              </span>
              <button className="btn" onClick={() => record(r)} disabled={busy}>
                납부함
              </button>
            </div>
          ))}
          {paidTx.slice(0, 6).map((t) => (
            <div key={t.id} className="cut-row" style={{ fontSize: 13 }}>
              <span className="muted" style={{ width: 84 }}>{t.occurred_at.slice(0, 10)}</span>
              <span className="cut-name">
                원금 {formatMan(t.principal_part ?? 0)} · 이자 {formatMan(t.interest_part ?? 0)}
              </span>
              <b className="tabular">{formatKRWBare(t.amount)}</b>
            </div>
          ))}
          {paidTx.length === 0 && due.length === 0 && pending.length === 0 && (
            <p className="muted small">
              {loan.payroll_deduction
                ? '월급에서 먼저 공제되는 대출이라 따로 기록할 게 없어요. 월급이 공제 후 금액으로 들어오니 지출로 두 번 잡히지 않아요. 잔액은 스케줄대로 줄어요.'
                : '결제 알림으로 들어온 상환은 여기서 "정리"하거나, 회차의 "납부함"으로 기록해요.'}
            </p>
          )}
        </div>

        {/* 중도상환 */}
        <div className="card" style={{ margin: 0 }}>
          <span className="eyebrow">중도상환</span>
          <label>
            미리 갚으면? (시뮬레이션)
            <div className="amount-input">
              <input
                inputMode="numeric"
                value={sim ? Number(sim.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : ''}
                onChange={(e) => setSim(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="예: 10,000,000"
              />
              <span className="amount-suffix">원</span>
            </div>
          </label>
          {simResult && (
            <p className="small" style={{ margin: '6px 0' }}>
              이자 <b className="pos">{formatMan(simResult.saved)}원</b> 절약, 회차당 상환액 → <b>{formatMan(simResult.nextPayment)}원</b>
              {loan.memo ? <span className="muted"> (중도상환수수료 확인: {loan.memo})</span> : null}
            </p>
          )}
          <form onSubmit={addPrepay} className="inline-form">
            <span className="field-label">실제로 중도상환했다면 기록</span>
            <div className="form-row">
              <input type="date" value={ppDate} onChange={(e) => setPpDate(e.target.value)} />
              <input
                inputMode="numeric"
                value={ppAmount ? Number(ppAmount.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : ''}
                onChange={(e) => setPpAmount(e.target.value)}
                placeholder="상환 원금"
              />
            </div>
            <div className="form-row">
              <input
                inputMode="numeric"
                value={ppFee ? Number(ppFee.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : ''}
                onChange={(e) => setPpFee(e.target.value)}
                placeholder="수수료 (선택)"
              />
              <button className="btn" disabled={busy || !ppAmount}>
                기록
              </button>
            </div>
          </form>
          {myPrepay.map((p) => (
            <div key={p.id} className="cut-row" style={{ fontSize: 13 }}>
              <span className="muted" style={{ width: 84 }}>{p.paid_on}</span>
              <span className="cut-name">
                중도상환 {formatMan(p.amount)}
                {p.fee ? ` (수수료 ${formatMan(p.fee)})` : ''}
              </span>
              <button className="icon-btn" onClick={() => run(() => deletePrepayment(p.id))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        {/* 스케줄 */}
        <div className="card" style={{ margin: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="eyebrow">상환 스케줄 ({s.rows.length}회)</span>
            <button className="link-btn" onClick={() => setShowAll((v) => !v)}>
              {showAll ? '줄이기' : '전체 보기'}
            </button>
          </div>
          <div className="schedule">
            <div className="schedule-row head">
              <span>회차·날짜</span>
              <span>원금</span>
              <span>이자</span>
              <span>잔액</span>
            </div>
            {list.map((r) => (
              <div key={r.no} className={`schedule-row ${r.past ? 'past' : ''} ${s.next?.no === r.no ? 'next' : ''}`}>
                <span>
                  {r.no}. {r.date.slice(2).replace(/-/g, '.')}
                  <small>
                    {r.rate.toFixed(2)}%{r.grace ? ' 거치' : ''}
                    {r.projected ? ' 예상' : ''}
                    {r.prepaid ? ` 중도${formatMan(r.prepaid)}` : ''}
                  </small>
                </span>
                <span className="tabular">{formatMan(r.principal)}</span>
                <span className="tabular">{formatMan(r.interest)}</span>
                <span className="tabular">{formatMan(r.balanceAfter)}</span>
              </div>
            ))}
          </div>
          <p className="muted small">
            이자는 "잔액 × 금리 × 기간"으로 계산해서 은행 고지액과 회차별로 몇백~몇천 원 다를 수 있어요. "예상"은 아직 공시되지 않은 미래 기준금리를 지금 값으로 가정한 회차예요.
          </p>
        </div>
      </div>
    </Modal>
  );
}
