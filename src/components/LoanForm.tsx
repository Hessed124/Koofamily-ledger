import { FormEvent, useMemo, useState } from 'react';
import { deleteLoan, saveLoan, useLedger } from '../data';
import { BASE_INDEX_LABEL, BaseIndex, METHOD_LABEL, RateType, RepayMethod, buildSchedule, ymd } from '../lib/loanSchedule';
import { Loan } from '../types';
import { formatKRWBare, formatMan } from '../utils';
import { Modal } from './Modal';

const num = (s: string) => Number(s.replace(/[^0-9.]/g, '')) || 0;
const won = (s: string) => (s ? Number(s.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : '');

export function LoanForm({ loan, onClose }: { loan: Loan | null; onClose: () => void }) {
  const { household, members, baseRates } = useLedger();
  const [name, setName] = useState(loan?.name ?? '');
  const [lender, setLender] = useState(loan?.lender ?? '');
  const [owner, setOwner] = useState<string | null>(loan?.owner_user_id ?? null);
  const [principal, setPrincipal] = useState(loan ? String(loan.principal) : '');
  const [startDate, setStartDate] = useState(loan?.start_date ?? ymd(new Date()));
  const [termYears, setTermYears] = useState(loan ? String(loan.term_months / 12) : '30');
  const [graceMonths, setGraceMonths] = useState(loan ? String(loan.grace_months) : '0');
  const [method, setMethod] = useState<RepayMethod>(loan?.method ?? 'equal_payment');
  const [interval, setInterval] = useState(loan?.pay_interval_months ?? 1);
  const [payDay, setPayDay] = useState(loan?.pay_day ? String(loan.pay_day) : '');
  const [rateType, setRateType] = useState<RateType>(loan?.rate_type ?? 'fixed');
  const [fixedRate, setFixedRate] = useState(loan?.fixed_rate != null ? String(loan.fixed_rate) : '');
  const [fixedYears, setFixedYears] = useState(loan?.fixed_months ? String(loan.fixed_months / 12) : '5');
  const [baseIndex, setBaseIndex] = useState<BaseIndex>(loan?.base_index ?? 'cofix_new');
  const [spread, setSpread] = useState(loan?.spread != null ? String(loan.spread) : '');
  const [resetMonths, setResetMonths] = useState(loan?.reset_months ?? 6);
  const [baseFloor, setBaseFloor] = useState(loan?.base_floor != null ? String(loan.base_floor) : '');
  const [payroll, setPayroll] = useState(loan?.payroll_deduction ?? false);
  const [business, setBusiness] = useState(loan?.business ?? false);
  const [closed, setClosed] = useState(loan?.closed ?? false);
  const [memo, setMemo] = useState(loan?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const draft: Loan | null = useMemo(() => {
    const p = num(principal);
    const term = Math.round(num(termYears) * 12);
    if (!p || !term || !startDate) return null;
    return {
      id: loan?.id ?? 'draft',
      household_id: household?.id ?? '',
      owner_user_id: owner,
      name: name.trim() || '대출',
      lender: lender.trim() || null,
      principal: p,
      start_date: startDate,
      term_months: term,
      grace_months: Math.round(num(graceMonths)),
      method,
      pay_interval_months: interval,
      pay_day: Math.min(31, Math.round(num(payDay))),
      rate_type: rateType,
      fixed_rate: fixedRate ? num(fixedRate) : null,
      fixed_months: rateType === 'mixed' ? Math.round(num(fixedYears) * 12) : null,
      base_index: rateType === 'fixed' ? null : baseIndex,
      spread: rateType === 'fixed' ? null : spread ? (spread.startsWith('-') ? -num(spread) : num(spread)) : 0,
      reset_months: rateType === 'fixed' ? null : baseIndex === 'pubfund' ? 3 : resetMonths,
      base_floor: rateType !== 'fixed' && baseIndex !== 'manual' && baseFloor ? num(baseFloor) : null,
      payroll_deduction: payroll,
      business,
      closed,
      memo: memo.trim() || null,
    };
  }, [principal, termYears, startDate, loan, household, owner, name, lender, graceMonths, method, interval, payDay, rateType, fixedRate, fixedYears, baseIndex, spread, resetMonths, baseFloor, payroll, business, closed, memo]);

  const preview = useMemo(() => (draft ? buildSchedule(draft, baseRates, [], []) : null), [draft, baseRates]);
  const latestBase = baseRates
    .filter((r) => r.index_code === baseIndex)
    .sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!household || !draft) return setError('원금·대출일·기간을 입력해 주세요');
    if (rateType !== 'variable' && !fixedRate) return setError('고정금리를 입력해 주세요');
    if (rateType !== 'fixed' && baseIndex !== 'manual' && !spread) return setError('가산금리를 입력해 주세요 (대출 약정서의 "가산금리 − 우대금리")');
    if (rateType === 'variable' && baseIndex === 'manual' && !fixedRate) return setError('현재 적용 금리를 입력해 주세요');
    if (draft.grace_months >= draft.term_months) return setError('거치기간은 총 기간보다 짧아야 해요');
    setBusy(true);
    setError(null);
    try {
      const { id: _id, household_id: _h, ...input } = draft;
      await saveLoan(household.id, input, loan?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장 실패');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!loan || !confirm(`"${loan.name}"을(를) 삭제할까요? 금리 기록·중도상환 기록도 함께 지워져요. 연결된 상환 내역은 남아요.`)) return;
    await deleteLoan(loan.id);
    onClose();
  };

  const firstRegular = preview?.rows.find((r) => !r.grace);

  return (
    <Modal title={loan ? '대출 수정' : '대출 추가'} onClose={onClose}>
      <form onSubmit={submit} className="form">
        <label>
          대출 이름
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 주택담보대출, 전세자금대출" />
        </label>
        <label>
          은행
          <input value={lender} onChange={(e) => setLender(e.target.value)} placeholder="예: 신한은행" />
        </label>

        <div className="field-label">누구 명의</div>
        <div className="segmented">
          <button type="button" className={owner === null ? 'active' : ''} onClick={() => setOwner(null)}>
            공동
          </button>
          {members.map((m) => (
            <button type="button" key={m.user_id} className={owner === m.user_id ? 'active' : ''} onClick={() => setOwner(m.user_id)}>
              {m.display_name}
            </button>
          ))}
        </div>

        <label>
          대출 원금
          <div className="amount-input">
            <input inputMode="numeric" value={won(principal)} onChange={(e) => setPrincipal(e.target.value.replace(/[^0-9]/g, ''))} placeholder="0" />
            <span className="amount-suffix">원</span>
          </div>
        </label>

        <div className="form-row">
          <label>
            대출일 (실행일)
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label>
            납부일 (매월 며칠)
            <input inputMode="numeric" value={payDay} onChange={(e) => setPayDay(e.target.value.replace(/[^0-9]/g, ''))} placeholder="대출일과 같음" />
          </label>
        </div>

        <div className="form-row">
          <label>
            총 대출기간 (년)
            <input inputMode="decimal" value={termYears} onChange={(e) => setTermYears(e.target.value)} />
          </label>
          <label>
            거치기간 (개월)
            <input inputMode="numeric" value={graceMonths} onChange={(e) => setGraceMonths(e.target.value.replace(/[^0-9]/g, ''))} />
          </label>
        </div>
        <p className="muted small" style={{ margin: '-6px 0 0' }}>
          총 기간은 거치기간을 포함해요. 예) 거치 1년 + 상환 20년 → 총 21년, 거치 12개월
        </p>

        <div className="field-label">상환 방식</div>
        <div className="segmented">
          {(Object.keys(METHOD_LABEL) as RepayMethod[]).map((m) => (
            <button type="button" key={m} className={method === m ? 'active' : ''} onClick={() => setMethod(m)}>
              {METHOD_LABEL[m]}
            </button>
          ))}
        </div>

        <div className="field-label">납부 주기</div>
        <div className="quick-chips">
          {[1, 2, 3, 6, 12].map((m) => (
            <button type="button" key={m} className={`quick-chip ${interval === m ? 'active' : ''}`} onClick={() => setInterval(m)}>
              {m === 1 ? '매월' : `${m}개월마다`}
            </button>
          ))}
        </div>

        <div className="field-label">금리 종류</div>
        <div className="segmented">
          {(
            [
              ['fixed', '고정'],
              ['variable', '변동'],
              ['mixed', '혼합 (고정→변동)'],
            ] as [RateType, string][]
          ).map(([v, l]) => (
            <button type="button" key={v} className={rateType === v ? 'active' : ''} onClick={() => setRateType(v)}>
              {l}
            </button>
          ))}
        </div>

        {rateType !== 'variable' && (
          <div className="form-row">
            <label>
              고정금리 (연 %)
              <input inputMode="decimal" value={fixedRate} onChange={(e) => setFixedRate(e.target.value)} placeholder="예: 3.95" />
            </label>
            {rateType === 'mixed' && (
              <label>
                고정 기간 (년)
                <input inputMode="decimal" value={fixedYears} onChange={(e) => setFixedYears(e.target.value)} />
              </label>
            )}
          </div>
        )}

        {rateType !== 'fixed' && (
          <div className="loan-variable-box">
            <div className="field-label">{rateType === 'mixed' ? '고정 기간 이후 ' : ''}변동금리 기준</div>
            <select
              value={baseIndex}
              onChange={(e) => {
                const v = e.target.value as BaseIndex;
                setBaseIndex(v);
                if (v === 'pubfund' && !baseFloor) setBaseFloor('2.25');
              }}
            >
              {(Object.keys(BASE_INDEX_LABEL) as BaseIndex[]).map((k) => (
                <option key={k} value={k}>
                  {BASE_INDEX_LABEL[k]}
                </option>
              ))}
            </select>
            {baseIndex !== 'manual' && latestBase && (
              <p className="muted small" style={{ margin: 0 }}>
                최신 {BASE_INDEX_LABEL[baseIndex]}: <b>{Number(latestBase.rate).toFixed(2)}%</b> ({latestBase.effective_date} 공시)
              </p>
            )}
            <div className="form-row">
              {baseIndex !== 'manual' ? (
                <label>
                  가산금리 (연 %, 우대로 빼면 −)
                  <div className="sign-input">
                    {/* 갤럭시 숫자 키패드엔 마이너스가 없어서 버튼으로 부호를 바꾼다 */}
                    <button
                      type="button"
                      className={`sign-btn ${spread.startsWith('-') ? 'neg' : ''}`}
                      onClick={() => setSpread(spread.startsWith('-') ? spread.slice(1) : `-${spread}`)}
                      aria-label="플러스/마이너스 바꾸기"
                    >
                      {spread.startsWith('-') ? '−' : '+'}
                    </button>
                    <input
                      inputMode="decimal"
                      value={spread.replace(/^-/, '')}
                      onChange={(e) => {
                        const v = e.target.value;
                        const neg = v.trim().startsWith('-') || spread.startsWith('-');
                        const digits = v.replace(/[^0-9.]/g, '');
                        setSpread(neg ? `-${digits}` : digits);
                      }}
                      placeholder="예: 1.45"
                    />
                  </div>
                </label>
              ) : (
                <label>
                  현재 적용 금리 (연 %)
                  <input inputMode="decimal" value={fixedRate} onChange={(e) => setFixedRate(e.target.value)} placeholder="예: 4.85" />
                </label>
              )}
              {baseIndex === 'pubfund' ? (
                <label>
                  기준금리 하한 (연 %)
                  <input inputMode="decimal" value={baseFloor} onChange={(e) => setBaseFloor(e.target.value)} placeholder="예: 2.25" />
                </label>
              ) : (
              <label>
                변동 주기
                <select value={resetMonths} onChange={(e) => setResetMonths(Number(e.target.value))}>
                  {[1, 3, 6, 12].map((m) => (
                    <option key={m} value={m}>
                      {m}개월
                    </option>
                  ))}
                </select>
              </label>
              )}
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              {baseIndex === 'pubfund'
                ? '재정경제부가 분기마다 고시하는 금리를 따라 1/1·4/1·7/1·10/1에 바뀌어요. 우대는 가산금리 칸에 마이너스로 넣어요 (예: 관광기금 1.25%p 우대 → -1.25, 기준금리 하한 2.25%).'
                : baseIndex === 'manual'
                ? '기준금리를 자동으로 따라가지 않아요. 은행에서 금리 변경 안내가 오면 대출 상세에서 새 금리를 입력해 주세요.'
                : '가산금리는 약정서의 "가산금리 − 우대금리"예요. 변동 주기가 돌아오는 날, 그때 최신 기준금리 + 가산금리로 자동 재계산돼요.'}
            </p>
            {rateType === 'variable' && baseIndex !== 'manual' && (
              <label>
                대출 당시 금리 (연 %, 선택)
                <input inputMode="decimal" value={fixedRate} onChange={(e) => setFixedRate(e.target.value)} placeholder="기준금리 기록이 없을 때만 사용" />
              </label>
            )}
          </div>
        )}

        <label>
          메모
          <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 중도상환수수료 3년 1.2%" />
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={payroll} onChange={(e) => setPayroll(e.target.checked)} />
          월급에서 먼저 공제돼요 (통장에서 따로 안 나감)
        </label>
        {payroll && (
          <p className="muted small" style={{ margin: '-6px 0 0' }}>
            사학연금·공무원연금 대여처럼 급여에서 원리금이 빠지고 들어오는 대출이에요. 월급이 이미 공제 후 금액으로 들어오니 지출·상환으로 따로 잡지 않고, 다가오는 결제에서도 빠져요. 잔액과 이자는 계속 계산돼요.
          </p>
        )}
        <label className="checkbox-row">
          <input type="checkbox" checked={business} onChange={(e) => setBusiness(e.target.checked)} />
          사업용 대출 (납부일만 보기)
        </label>
        {business && (
          <p className="muted small" style={{ margin: '-6px 0 0' }}>
            사업 가계부에서 따로 관리하는 대출이에요. 여기서는 다음 납부일과 거치(이자만)·원리금 여부만 보여주고, 남은 원금 합계·이번 달 상환·홈 화면·상환 연결에서는 빠져요.
          </p>
        )}
        {loan && (
          <label className="checkbox-row">
            <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />
            다 갚았어요 (완납)
          </label>
        )}

        {preview && firstRegular && (
          <div className="card" style={{ margin: 0, padding: 14 }}>
            <span className="eyebrow">미리보기</span>
            {preview.rows[0]?.grace && (
              <div className="metric">
                <span>거치기간 회차당 (이자만)</span>
                <strong>₩ {formatKRWBare(preview.rows[0].payment)}</strong>
              </div>
            )}
            <div className="metric">
              <span>
                {interval === 1 ? '월' : `${interval}개월마다`} 상환액 (첫 회차)
              </span>
              <strong>₩ {formatKRWBare(firstRegular.payment)}</strong>
            </div>
            <div className="metric">
              <span>현재 금리</span>
              <strong>{preview.currentRate.toFixed(2)}%</strong>
            </div>
            <div className="metric">
              <span>총 이자 (예상)</span>
              <strong>{formatMan(preview.totalInterest)}원</strong>
            </div>
            <div className="metric">
              <span>만기</span>
              <strong>{preview.endDate}</strong>
            </div>
          </div>
        )}

        {error && <div className="error">{error}</div>}
        <div className="form-actions">
          {loan && (
            <button type="button" className="btn" style={{ color: 'var(--neg)' }} onClick={remove}>
              삭제
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
