import { FormEvent, useState } from 'react';
import { Plus, Repeat } from 'lucide-react';
import { RecurringInput, deleteRecurring, saveRecurring, useLedger } from '../data';
import { EXPENSE_GROUPS, INCOME_GROUPS, BUSINESS_EXPENSE, BUSINESS_INCOME } from '../../supabase/functions/_shared/categories.ts';
import { RecurringRule } from '../types';
import { formatMan, monthKey } from '../utils';
import { Modal } from './Modal';

const KIND_LABEL = { expense: '지출', income: '수입', transfer: '이체' } as const;

export function Recurring() {
  const { recurring, members } = useLedger();
  const [editing, setEditing] = useState<RecurringRule | null | 'new'>(null);
  const total = recurring.filter((r) => r.active && r.kind === 'expense').reduce((a, r) => a + r.amount, 0);

  return (
    <div className="sub-screen">
      <div className="screen-header">
        <h2 className="serif">반복 거래</h2>
        <button className="btn primary" onClick={() => setEditing('new')}>
          <Plus size={16} /> 추가
        </button>
      </div>
      <p className="muted small">
        알림이 안 오는 자동이체(보험료·적금·학원비·현금 월세 등)를 한 번만 등록하면 매달 그날 자동으로 들어가요. 월말에 뱅크샐러드 엑셀을 가져오면, 앞뒤 3일 안의 같은 거래는 두 번 들어가지 않고 엑셀 금액으로 맞춰져요.
      </p>
      {recurring.length === 0 ? (
        <div className="empty">등록된 반복 거래가 없어요.</div>
      ) : (
        <>
          <div className="card" style={{ padding: 12 }}>
            <div className="metric">
              <span>매달 나가는 반복 지출</span>
              <strong>{formatMan(total)}원</strong>
            </div>
          </div>
          <div className="list">
            {recurring.map((r) => (
              <div key={r.id} className="list-item" onClick={() => setEditing(r)} style={{ cursor: 'pointer', opacity: r.active ? 1 : 0.5 }}>
                <span className="cat-dot" style={{ background: '#7C8FA6' }}>
                  <Repeat size={14} />
                </span>
                <div className="item-main">
                  <div className="item-title">
                    {r.name}
                    {r.business && <span className="badge">사업</span>}
                    {!r.active && <span className="badge">멈춤</span>}
                  </div>
                  <div className="item-meta">
                    매달 {r.day_of_month}일 · {KIND_LABEL[r.kind]} · {r.major}
                    {r.owner_user_id && ` · ${members.find((m) => m.user_id === r.owner_user_id)?.display_name ?? ''}`}
                    {r.end_month ? ` · ${r.end_month.slice(0, 7)}까지` : ''}
                  </div>
                </div>
                <div className="item-amount tabular">{formatMan(r.amount)}</div>
              </div>
            ))}
          </div>
        </>
      )}
      {editing && <RecurringForm rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function RecurringForm({
  rule,
  preset,
  lockCategory,
  onClose,
}: {
  rule: RecurringRule | null;
  preset?: Partial<RecurringInput>;
  lockCategory?: boolean;
  onClose: () => void;
}) {
  const { household, members, userId } = useLedger();
  const base = { ...preset, ...(rule ?? {}) };
  const [name, setName] = useState(base.name ?? '');
  const [kind, setKind] = useState<RecurringRule['kind']>(base.kind ?? 'expense');
  const [amount, setAmount] = useState(base.amount ? String(base.amount) : '');
  const [major, setMajor] = useState(base.major ?? '보험·금융');
  const [day, setDay] = useState(String(base.day_of_month ?? 25));
  const [fixed, setFixed] = useState(base.fixed ?? true);
  const [business, setBusiness] = useState(base.business ?? false);
  const [owner, setOwner] = useState<string | null>(base.owner_user_id === undefined ? userId : base.owner_user_id);
  const [start, setStart] = useState((base.start_month ?? `${monthKey()}-01`).slice(0, 7));
  const [end, setEnd] = useState(base.end_month ? base.end_month.slice(0, 7) : '');
  const [active, setActive] = useState(base.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = kind === 'income' ? INCOME_GROUPS.filter((g) => g.major !== '사업소득') : EXPENSE_GROUPS;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!household || !name.trim() || !n) return setError('이름과 금액을 넣어 주세요');
    setBusy(true);
    try {
      await saveRecurring(
        household.id,
        {
          name: name.trim(),
          kind,
          amount: n,
          major: kind === 'transfer' ? '이체' : business ? (kind === 'income' ? BUSINESS_INCOME : BUSINESS_EXPENSE) : major,
          minor: lockCategory ? preset?.minor ?? null : null,
          day_of_month: Math.min(31, Math.max(1, Number(day) || 1)),
          fixed: kind === 'expense' && fixed,
          business: kind !== 'transfer' && business,
          owner_user_id: owner,
          start_month: `${start}-01`,
          end_month: end ? `${end}-01` : null,
          active,
        },
        rule?.id,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장 실패');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!rule || !confirm(`"${rule.name}" 반복을 삭제할까요? 이미 들어간 내역은 남아요.`)) return;
    await deleteRecurring(rule.id);
    onClose();
  };

  return (
    <Modal title={rule ? '반복 거래 수정' : lockCategory ? '용돈 설정' : '반복 거래 추가'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          이름
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 실손보험, 첫째 학원비" />
        </label>
        {!lockCategory && (
          <div className="segmented">
            {(Object.keys(KIND_LABEL) as RecurringRule['kind'][]).map((k) => (
              <button type="button" key={k} className={kind === k ? 'active' : ''} onClick={() => setKind(k)}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
        )}
        <label>
          금액
          <div className="amount-input">
            <input
              inputMode="numeric"
              value={amount ? Number(amount).toLocaleString('ko-KR') : ''}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="0"
            />
            <span className="amount-suffix">원</span>
          </div>
        </label>
        <label>
          매달 며칠
          <input inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value.replace(/[^0-9]/g, ''))} />
        </label>
        {!lockCategory && kind !== 'transfer' && (
          <label className="checkbox-row">
            <input type="checkbox" checked={business} onChange={(e) => setBusiness(e.target.checked)} />
            사업 {kind === 'income' ? '매출' : '지출'}
          </label>
        )}
        {!lockCategory && kind !== 'transfer' && !business && (
          <>
            <div className="field-label">카테고리</div>
            <div className="quick-chips">
              {groups.map((g) => (
                <button type="button" key={g.major} className={`quick-chip ${major === g.major ? 'active' : ''}`} onClick={() => setMajor(g.major)}>
                  {g.major}
                </button>
              ))}
            </div>
          </>
        )}
        {!lockCategory && members.length > 1 && (
          <>
            <div className="field-label">누구 것</div>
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
          </>
        )}
        <div className="form-row">
          <label>
            시작 달
            <input type="month" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            끝 달 (선택)
            <input type="month" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        {kind === 'expense' && !lockCategory && (
          <label className="checkbox-row">
            <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
            고정비
          </label>
        )}
        {rule && (
          <label className="checkbox-row">
            <input type="checkbox" checked={!active} onChange={(e) => setActive(!e.target.checked)} />
            잠시 멈추기
          </label>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          저장하면 시작 달부터 오늘까지 날짜가 지난 달은 바로 채워져요.
        </p>
        {error && <div className="error">{error}</div>}
        <div className="form-actions">
          {rule && (
            <button type="button" className="btn" style={{ color: 'var(--neg)' }} onClick={remove}>
              삭제
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
