import { FormEvent, useMemo, useState } from 'react';
import { CreditCard, Plus } from 'lucide-react';
import { deleteCard, saveCard, updateMySalary, useLedger } from '../data';
import { Card } from '../types';
import {
  cycleLabel,
  installments,
  payDate,
  performance,
  remainingInstallments,
  upcomingCardBills,
  yearEnd,
} from '../lib/cards';
import { formatKRWBare, formatMan } from '../utils';
import { Modal } from './Modal';

export function Cards() {
  const { cards, cardUsage, cardBills, transactions, privateTx, members, userId, household } = useLedger();
  const [editing, setEditing] = useState<Card | null | 'new'>(null);
  const [salaryDraft, setSalaryDraft] = useState('');

  const upcoming = useMemo(() => upcomingCardBills(cards, cardBills), [cards, cardBills]);
  const leftAll = useMemo(() => remainingInstallments(cards, cardBills), [cards, cardBills]);
  const perf = useMemo(() => performance(cards, cardUsage.thisMonth), [cards, cardUsage]);
  const lastPerf = useMemo(() => performance(cards, cardUsage.lastMonth), [cards, cardUsage]);
  const inst = useMemo(() => installments([...transactions, ...privateTx], cards), [transactions, privateTx, cards]);
  const ye = useMemo(() => yearEnd(members, cards, cardUsage.year), [members, cards, cardUsage]);
  const me = members.find((m) => m.user_id === userId);

  // 카드에 연결 안 된 결제수단 이름
  const unlinked = useMemo(() => {
    const linked = new Set(cards.flatMap((c) => c.method_aliases));
    const m = new Map<string, number>();
    for (const t of [...transactions, ...privateTx]) {
      if (t.kind !== 'expense' || !t.method || t.card_id || linked.has(t.method)) continue;
      m.set(t.method, (m.get(t.method) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [cards, transactions, privateTx]);

  const saveSalary = async (e: FormEvent) => {
    e.preventDefault();
    if (!household) return;
    const n = Number(salaryDraft.replace(/[^0-9]/g, ''));
    await updateMySalary(household.id, userId, n || null);
    setSalaryDraft('');
  };

  return (
    <div className="sub-screen">
      <div className="screen-header">
        <h2 className="serif">카드·할부</h2>
        <button className="btn primary" onClick={() => setEditing('new')}>
          <Plus size={16} /> 카드 추가
        </button>
      </div>

      {cards.length === 0 && (
        <div className="empty">
          카드를 등록하면 다음 결제일에 나갈 카드값, 남은 할부금, 실적을 계산해요.
          <br />
          결제일과 사용 기간은 카드사 앱의 "결제일 안내"에서 확인할 수 있어요.
        </div>
      )}

      {upcoming.length > 0 && (
        <div className="card">
          <span className="eyebrow">다가오는 카드값 (숨김 거래 포함 합계)</span>
          {upcoming.map((u) => (
            <div key={u.label} className="cut-row">
              <span className="muted" style={{ width: 56 }}>
                {u.date.getMonth() + 1}/{u.date.getDate()}
              </span>
              <span className="cut-name">
                {u.label}
                {u.detail && <small className="muted"> · {u.detail}</small>}
              </span>
              <b className="tabular">{formatKRWBare(u.amount)}</b>
            </div>
          ))}
          <div className="metric" style={{ marginTop: 6 }}>
            <span>아직 안 나간 할부금 전체</span>
            <strong>{formatMan(leftAll)}원</strong>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            예상치예요. 해외 결제 환율, 연회비, 할부 수수료, 취소 반영 시점 때문에 실제 청구액과 다를 수 있어요.
          </p>
        </div>
      )}

      {perf.length > 0 && (
        <div className="card">
          <span className="eyebrow">이번 달 실적 (숨김 거래 포함)</span>
          {perf.map((p) => {
            const last = lastPerf.find((x) => x.card.id === p.card.id);
            return (
              <div key={p.card.id} style={{ margin: '8px 0' }}>
                <div className="metric" style={{ margin: 0 }}>
                  <span>{p.card.name}</span>
                  <strong>
                    {formatMan(p.used)} / {formatMan(p.target)}
                  </strong>
                </div>
                <div className="bar">
                  <div className="bar-fill" style={{ width: `${Math.min(100, p.pct * 100)}%`, background: p.pct >= 1 ? 'var(--pos)' : 'var(--accent)' }} />
                </div>
                <div className="muted small" style={{ margin: '2px 0 0' }}>
                  {p.pct >= 1
                    ? '실적 채웠어요. 이제 체크카드로 써도 혜택은 그대로예요.'
                    : `${formatMan(p.target - p.used)}원 더 쓰면 다음 달 혜택을 받아요.`}
                  {last && ` · 지난달 ${formatMan(last.used)}${last.pct >= 1 ? ' (달성)' : ' (미달)'}`}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="card">
        <span className="eyebrow">연말정산 카드 공제 25% (올해)</span>
        {ye.length === 0 && (
          <p className="muted small">총급여를 넣으면 카드 사용액이 공제 문턱(총급여의 25%)을 넘었는지 알려줘요. 근로소득자만 해당돼요.</p>
        )}
        {ye.map((y) => (
          <div key={y.member.user_id} style={{ margin: '8px 0' }}>
            <div className="metric" style={{ margin: 0 }}>
              <span>
                {y.member.display_name} · 총급여 {formatMan(y.salary)}
              </span>
              <strong>
                {formatMan(y.total)} / {formatMan(y.threshold)}
              </strong>
            </div>
            <div className="bar">
              <div className="bar-fill" style={{ width: `${Math.min(100, (y.total / y.threshold) * 100)}%`, background: y.total >= y.threshold ? 'var(--pos)' : 'var(--accent)' }} />
            </div>
            <div className="muted small" style={{ margin: '2px 0 0' }}>
              신용 {formatMan(y.credit)} · 체크 {formatMan(y.check)}.{' '}
              {y.total >= y.threshold
                ? '문턱을 넘었어요. 이제부터는 공제율이 높은 체크카드·현금영수증(30%)이 신용카드(15%)보다 유리해요.'
                : `${formatMan(y.threshold - y.total)}원 더 쓰기 전까지는 혜택 좋은 신용카드를 써도 공제 차이가 없어요.`}
            </div>
          </div>
        ))}
        <form onSubmit={saveSalary} className="form-row" style={{ marginTop: 8 }}>
          <input
            inputMode="numeric"
            value={salaryDraft ? Number(salaryDraft).toLocaleString('ko-KR') : ''}
            onChange={(e) => setSalaryDraft(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder={me?.annual_salary ? `내 총급여 ${formatMan(me.annual_salary)} (바꾸기)` : '내 총급여 (연봉, 원)'}
          />
          <button className="btn" disabled={!salaryDraft}>
            저장
          </button>
        </form>
        <p className="muted small" style={{ margin: '6px 0 0' }}>
          본인 카드로 등록한 카드만 더해요. 현금영수증·전통시장·대중교통 추가 공제는 빠져 있어요.
        </p>
      </div>

      {inst.length > 0 && (
        <div className="card">
          <span className="eyebrow">진행 중인 할부</span>
          {inst.map((i) => (
            <div key={i.t.id} className="cut-row">
              <span className="cut-name">
                {i.t.merchant || i.t.major}
                <small className="muted">
                  {' '}
                  · {i.months}개월 중 {i.paid}회 · 월 {formatMan(i.perMonth)}
                  {i.t.installment_interest ? ' · 유이자' : ''}
                </small>
              </span>
              <b className="tabular">남은 {formatMan(i.left)}</b>
            </div>
          ))}
        </div>
      )}

      <div className="list" style={{ gap: 8 }}>
        {cards.map((c) => {
          const owner = members.find((m) => m.user_id === c.owner_user_id)?.display_name ?? '공동';
          const next = upcoming.find((u) => u.label === c.name);
          return (
            <button key={c.id} className="loan-card" onClick={() => setEditing(c)}>
              <div className="loan-card-top">
                <div>
                  <div className="item-title">
                    <CreditCard size={14} /> {c.name}
                    {c.allowance_card && <span className="badge">용돈 카드</span>}
                    {!c.active && <span className="badge">사용 안 함</span>}
                  </div>
                  <div className="item-meta">
                    {owner} · {c.card_type === 'credit' ? `신용 · ${c.pay_day}일 결제 · ${cycleLabel(c)}` : '체크 (바로 출금)'}
                  </div>
                  <div className="item-meta">연결: {c.method_aliases.length ? c.method_aliases.join(', ') : '없음'}</div>
                </div>
                {next && <div className="loan-rate" style={{ fontSize: 15 }}>{formatMan(next.amount)}</div>}
              </div>
            </button>
          );
        })}
      </div>

      {unlinked.length > 0 && (
        <div className="insight tip" style={{ marginTop: 12 }}>
          <div>
            <div className="insight-title">카드에 연결 안 된 결제수단 {unlinked.length}개</div>
            <div className="insight-body">
              {unlinked
                .slice(0, 6)
                .map(([m, n]) => `${m}(${n}건)`)
                .join(', ')}
              . 카드를 열어 연결하면 카드값·실적에 들어가요.
            </div>
          </div>
        </div>
      )}

      {editing && (
        <CardForm
          card={editing === 'new' ? null : editing}
          methods={[...new Set([...unlinked.map(([m]) => m), ...(editing !== 'new' && editing ? editing.method_aliases : [])])]}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function CardForm({ card, methods, onClose }: { card: Card | null; methods: string[]; onClose: () => void }) {
  const { household, members, userId } = useLedger();
  const [name, setName] = useState(card?.name ?? '');
  const [owner, setOwner] = useState<string | null>(card ? card.owner_user_id : userId);
  const [type, setType] = useState<Card['card_type']>(card?.card_type ?? 'credit');
  const [payDay, setPayDay] = useState(String(card?.pay_day ?? 14));
  const [cycleStart, setCycleStart] = useState(String(card?.cycle_start_day ?? 1));
  const [cycleOffset, setCycleOffset] = useState(card?.cycle_month_offset ?? 1);
  const [target, setTarget] = useState(card?.performance_target ? String(card.performance_target) : '');
  const [aliases, setAliases] = useState<string[]>(card?.method_aliases ?? []);
  const [aliasDraft, setAliasDraft] = useState('');
  const [allowance, setAllowance] = useState(card?.allowance_card ?? false);
  const [active, setActive] = useState(card?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview: Card = {
    id: 'x',
    household_id: '',
    owner_user_id: owner,
    name,
    card_type: type,
    pay_day: Number(payDay) || 1,
    cycle_start_day: Number(cycleStart) || 1,
    cycle_month_offset: cycleOffset,
    performance_target: null,
    method_aliases: aliases,
    allowance_card: allowance,
    active,
    memo: null,
  };
  const today = new Date();
  const bm = `${today.getFullYear()}-${String(today.getMonth() + 2 > 12 ? 1 : today.getMonth() + 2).padStart(2, '0')}`;
  const nextPay = payDate(preview, today.getMonth() === 11 ? `${today.getFullYear() + 1}-01` : bm);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!household || !name.trim()) return setError('카드 이름을 넣어 주세요');
    if (allowance && owner !== userId) return setError('용돈 카드는 본인 카드만 지정할 수 있어요');
    setBusy(true);
    try {
      await saveCard(
        household.id,
        {
          owner_user_id: owner,
          name: name.trim(),
          card_type: type,
          pay_day: Math.min(31, Math.max(1, Number(payDay) || 1)),
          cycle_start_day: Math.min(31, Math.max(1, Number(cycleStart) || 1)),
          cycle_month_offset: cycleOffset,
          performance_target: Number(target) || null,
          method_aliases: aliases,
          allowance_card: allowance,
          active,
          memo: null,
        },
        card?.id,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장 실패');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!card || !confirm(`"${card.name}" 카드를 삭제할까요? 거래 내역은 남아요.`)) return;
    await deleteCard(card.id);
    onClose();
  };

  const toggleAlias = (m: string) => setAliases(aliases.includes(m) ? aliases.filter((x) => x !== m) : [...aliases, m]);

  return (
    <Modal title={card ? '카드 수정' : '카드 추가'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          카드 이름
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 신한 Deep Dream" />
        </label>
        <div className="field-label">명의</div>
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
        <div className="field-label">종류</div>
        <div className="segmented">
          <button type="button" className={type === 'credit' ? 'active' : ''} onClick={() => setType('credit')}>
            신용카드
          </button>
          <button type="button" className={type === 'check' ? 'active' : ''} onClick={() => setType('check')}>
            체크카드 (바로 출금)
          </button>
        </div>
        {type === 'credit' && (
          <>
            <label>
              결제일 (매월)
              <input inputMode="numeric" value={payDay} onChange={(e) => setPayDay(e.target.value.replace(/[^0-9]/g, ''))} />
            </label>
            <div className="field-label">사용 기간 (카드사 앱의 "이용 기간")</div>
            <div className="form-row">
              <select value={cycleOffset} onChange={(e) => setCycleOffset(Number(e.target.value))}>
                <option value={2}>전전월</option>
                <option value={1}>전월</option>
                <option value={0}>당월</option>
              </select>
              <input inputMode="numeric" value={cycleStart} onChange={(e) => setCycleStart(e.target.value.replace(/[^0-9]/g, ''))} />
              <span className="muted small" style={{ margin: 0, flex: 'none' }}>
                일부터 한 달
              </span>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              → {cycleLabel(preview)} 사용분이 다음 {nextPay.getMonth() + 1}월 {nextPay.getDate()}일에 나가요. 예) 14일 결제는 보통 "전월 1일부터".
            </p>
          </>
        )}
        <label>
          전월 실적 기준 (선택)
          <div className="amount-input">
            <input
              inputMode="numeric"
              value={target ? Number(target).toLocaleString('ko-KR') : ''}
              onChange={(e) => setTarget(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="예: 300,000"
            />
            <span className="amount-suffix">원</span>
          </div>
        </label>

        <div className="field-label">연결할 결제수단 이름 (알림·뱅크샐러드에 찍히는 이름)</div>
        {methods.length > 0 && (
          <div className="quick-chips">
            {methods.map((m) => (
              <button type="button" key={m} className={`quick-chip small ${aliases.includes(m) ? 'active' : ''}`} onClick={() => toggleAlias(m)}>
                {m}
              </button>
            ))}
          </div>
        )}
        <div className="form-row">
          <input value={aliasDraft} onChange={(e) => setAliasDraft(e.target.value)} placeholder="직접 입력 (예: 신한카드)" />
          <button
            type="button"
            className="btn"
            onClick={() => {
              const v = aliasDraft.trim();
              if (v && !aliases.includes(v)) setAliases([...aliases, v]);
              setAliasDraft('');
            }}
          >
            추가
          </button>
        </div>
        {aliases.filter((a) => !methods.includes(a)).length > 0 && (
          <div className="quick-chips">
            {aliases
              .filter((a) => !methods.includes(a))
              .map((a) => (
                <button type="button" key={a} className="quick-chip small active" onClick={() => toggleAlias(a)}>
                  {a} ✕
                </button>
              ))}
          </div>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          같은 카드사 카드가 두 장이면, 알림만으로는 구분이 안 될 수 있어요. 그럴 땐 명의로 나누고, 월말 엑셀 가져오기 때 맞춰져요.
        </p>

        {owner === userId && (
          <label className="checkbox-row">
            <input type="checkbox" checked={allowance} onChange={(e) => setAllowance(e.target.checked)} />
            용돈 카드 (이 카드 결제는 자동으로 숨김, 실적·카드값에는 합계로만 반영)
          </label>
        )}
        {card && (
          <label className="checkbox-row">
            <input type="checkbox" checked={!active} onChange={(e) => setActive(!e.target.checked)} />
            이제 안 쓰는 카드
          </label>
        )}
        {error && <div className="error">{error}</div>}
        <div className="form-actions">
          {card && (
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
