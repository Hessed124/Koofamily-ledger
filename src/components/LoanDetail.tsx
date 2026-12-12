import { FormEvent, useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import {
  addPrepayment,
  deleteLoanBalance,
  deletePrepayment,
  deleteRateOverride,
  addPubfundRate,
  recordRepayment,
  saveLoanBalance,
  saveRateOverride,
  useLedger,
} from '../data';
import { METHOD_LABEL, RATE_TYPE_LABEL, addMonths, quarterStart, ymd } from '../lib/loanSchedule';
import { LoanStatus, localYmd } from '../lib/loanStatus';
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
  s: LoanStatus;
  pending: Pending[];
  onEdit: () => void;
  onClose: () => void;
}) {
  const { household, overrides, prepayments, baseRates, members, loanBalances, reload } = useLedger();
  const [balDate, setBalDate] = useState(ymd(new Date()));
  const [balAmount, setBalAmount] = useState('');
  const [editPay, setEditPay] = useState<string | null>(null);
  const [payP, setPayP] = useState('');
  const [ovDate, setOvDate] = useState(ymd(new Date()));
  const [ovRate, setOvRate] = useState('');
  const [ppDate, setPpDate] = useState(ymd(new Date()));
  const [ppAmount, setPpAmount] = useState('');
  const [ppFee, setPpFee] = useState('');
  const [sim, setSim] = useState('');
  const [busy, setBusy] = useState(false);

  const myOverrides = overrides.filter((o) => o.loan_id === loan.id).sort((a, b) => b.effective_date.localeCompare(a.effective_date));
  const myPrepay = prepayments.filter((p) => p.loan_id === loan.id).sort((a, b) => b.paid_on.localeCompare(a.paid_on));
  const myBalances = loanBalances.filter((b) => b.loan_id === loan.id).sort((a, b) => b.as_of.localeCompare(a.as_of));
  const paidTx = s.payments;

  // 중도상환 시뮬레이션 (지금 금리가 이어진다고 보고 단순 추정)
  const simResult = useMemo(() => {
    const amt = Number(sim.replace(/[^0-9]/g, ''));
    if (!amt || amt >= s.balance || !s.balance) return null;
    return { saved: Math.round(s.remainingInterest * (amt / s.balance)) };
  }, [sim, s]);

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

  const addBalance = (e: FormEvent) => {
    e.preventDefault();
    const a = Number(balAmount.replace(/[^0-9]/g, ''));
    if (!balAmount) return;
    run(async () => {
      await saveLoanBalance(loan.id, balDate, a);
      setBalAmount('');
      await reload();
    });
  };

  /** 상환 기록의 원금/이자를 은행 앱 숫자로 고치기 */
  const fixPayment = (t: (typeof paidTx)[number]) =>
    run(async () => {
      const p = Math.min(t.amount, Number(payP.replace(/[^0-9]/g, '')) || 0);
      await recordRepayment(household!.id, loan, {
        date: localYmd(t.occurred_at),
        principal: p,
        interest: t.amount - p,
        owner: t.owner_user_id,
        existingTxId: t.id,
      });
      setEditPay(null);
      setPayP('');
      await reload();
    });

  const convertAll = () =>
    run(async () => {
      for (const p of pending) {
        await recordRepayment(household!.id, loan, {
          date: localYmd(p.t.occurred_at),
          principal: p.principal,
          interest: p.interest,
          owner: p.t.owner_user_id,
          existingTxId: p.t.id,
        });
      }
    });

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
  const ownerName = loan.owner_user_id ? members.find((m) => m.user_id === loan.owner_user_id)?.display_name : '공동';

  return (
    <Modal title={loan.name} onClose={onClose}>
      <div className="form">
        <div className="loan-detail-head">
          <div>
            <span className="eyebrow">남은 원금</span>
            <div className="loan-big tabular">
              {s.balanceEstimated ? '약 ' : ''}₩ {formatKRWBare(s.balance)}
            </div>
            <div className="muted small" style={{ margin: 0 }}>
              {s.balanceNote}
            </div>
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
        {s.nextDue && (
          <div className="metric">
            <span>
              다음 납부 {s.nextDue.date}
              {s.nextDue.grace ? ' · 거치 (이자만)' : ' · 원리금'}
              {loan.payroll_deduction ? ' · 월급에서 공제' : ''}
            </span>
            {!loan.business && (
              <strong>
                {s.nextDue.estimated ? '약 ' : ''}
                {formatMan(s.nextDue.amount)}원
              </strong>
            )}
          </div>
        )}
        {s.graceEnd && (
          <div className="metric">
            <span>원금 상환 시작</span>
            <strong>
              {s.graceEnd}
              {s.inGrace ? ' (거치 중)' : ''}
            </strong>
          </div>
        )}
        <div className="metric">
          <span>앞으로 낼 이자 (지금 금리 기준 추정)</span>
          <strong>약 {formatMan(s.remainingInterest)}</strong>
        </div>
        <div className="metric">
          <span>기간</span>
          <strong>
            {loan.start_date} ~ {s.endDate}
            {loan.grace_months ? ` (거치 ${loan.grace_months}개월)` : ''}
          </strong>
        </div>

        {/* 실제 잔액 */}
        <div className="card" style={{ margin: 0 }}>
          <span className="eyebrow">실제 남은 원금 (은행 앱 기준)</span>
          <form onSubmit={addBalance} className="inline-form">
            <span className="field-label">
              {myBalances.length ? '은행 앱과 다르면 다시 적어 주세요' : '은행 앱에서 본 남은 원금을 한 번 적어 주세요'}
            </span>
            <div className="form-row">
              <input type="date" value={balDate} onChange={(e) => setBalDate(e.target.value)} />
              <input
                inputMode="numeric"
                value={balAmount ? Number(balAmount.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : ''}
                onChange={(e) => setBalAmount(e.target.value)}
                placeholder="남은 원금"
              />
              <button className="btn" disabled={busy || !balAmount}>
                저장
              </button>
            </div>
          </form>
          {myBalances.slice(0, 4).map((b) => (
            <div key={b.as_of} className="cut-row" style={{ fontSize: 13 }}>
              <span className="muted" style={{ width: 84 }}>{b.as_of}</span>
              <span className="cut-name">은행 잔액</span>
              <b className="tabular">{formatKRWBare(b.balance)}</b>
              <button className="icon-btn" onClick={() => run(async () => { await deleteLoanBalance(loan.id, b.as_of); await reload(); })}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <p className="muted small" style={{ margin: '6px 0 0' }}>
            {loan.payroll_deduction
              ? '월급에서 공제되는 대출은 통장 기록이 없어서, 적어 둔 잔액 이후는 추정이에요. 가끔 실제 잔액으로 맞춰 주세요.'
              : '이 날 이후 상환 기록의 원금만큼 자동으로 줄어요. 한 달에 한 번이나 차이가 날 때만 맞춰 주세요.'}
          </p>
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
                  {' '}
                  기준금리가 새로 공시되면 자동으로 다시 계산돼요.
                </div>
              </div>
            </div>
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
                    .map((p) => `${localYmd(p.t.occurred_at).slice(5)} ${formatMan(p.t.amount)}원`)
                    .join(', ')}
                  {pending.length > 3 ? ' 외' : ''}
                </div>
                <button className="btn primary" style={{ marginTop: 8 }} onClick={convertAll} disabled={busy}>
                  지출로 잡힌 상환 정리 (원금·이자로 나누기)
                </button>
              </div>
            </div>
          )}
          {paidTx.slice(0, 8).map((t) => (
            <div key={t.id}>
              <div className="cut-row" style={{ fontSize: 13, cursor: 'pointer' }} onClick={() => { setEditPay(editPay === t.id ? null : t.id); setPayP(String(t.principal_part ?? 0)); }}>
                <span className="muted" style={{ width: 84 }}>{localYmd(t.occurred_at)}</span>
                <span className="cut-name">
                  원금 {formatMan(t.principal_part ?? 0)} · 이자 {formatMan(t.interest_part ?? 0)}
                </span>
                <b className="tabular">{formatKRWBare(t.amount)}</b>
              </div>
              {editPay === t.id && (
                <div className="form-row" style={{ margin: '4px 0 8px', alignItems: 'flex-end' }}>
                  <label>
                    은행 앱의 원금
                    <input inputMode="numeric" value={payP ? Number(payP.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : ''} onChange={(e) => setPayP(e.target.value)} />
                  </label>
                  <button className="btn" onClick={() => fixPayment(t)} disabled={busy}>
                    고치기
                  </button>
                </div>
              )}
            </div>
          ))}
          {paidTx.length > 0 && !loan.payroll_deduction && (
            <p className="muted small" style={{ margin: '6px 0 0' }}>
              원금·이자는 날수로 추정해 나눠요. 은행 앱 숫자와 다르면 내역을 눌러 원금을 고쳐 주세요.
            </p>
          )}
          {paidTx.length === 0 && pending.length === 0 && (
            <p className="muted small">
              {loan.payroll_deduction
                ? '월급에서 먼저 공제되는 대출이라 따로 기록할 게 없어요. 월급이 공제 후 금액으로 들어오니 지출로 두 번 잡히지 않아요.'
                : '상환 알림이 오면 여기에 원금·이자로 나뉘어 쌓여요. 지출로 잡힌 상환은 위에서 "정리"할 수 있어요.'}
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
              이자 약 <b className="pos">{formatMan(simResult.saved)}원</b> 절약 (지금 금리 기준 추정)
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

      </div>
    </Modal>
  );
}
