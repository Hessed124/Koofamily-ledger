import { FormEvent, KeyboardEvent, useMemo, useState } from 'react';
import { EyeOff, Repeat, Undo2, X } from 'lucide-react';
import { addRefund, deleteTransaction, learnMerchant, recordRepayment, saveRecurring, saveTransaction, useLedger } from '../data';
import { useLoanSummaries } from './Loans';
import { estimateSplit, localYmd } from '../lib/loanStatus';
import {
  BUSINESS_EXPENSE,
  BUSINESS_INCOME,
  EXPENSE_GROUPS,
  INCOME_GROUPS,
  categorize,
  colorOf,
  groupOf,
} from '../../supabase/functions/_shared/categories.ts';
import { Kind, Transaction } from '../types';
import { cardOf } from '../lib/cards';
import { formatKRWBare, toLocalInput } from '../utils';
import { Modal } from './Modal';

export interface TxPreset {
  kind?: Kind;
  business?: boolean;
  private?: boolean;
  tags?: string[];
}

const INSTALLMENT_CHOICES = [2, 3, 4, 5, 6, 10, 12];

export function TransactionForm({ tx, onClose, preset }: { tx: Transaction | null; onClose: () => void; preset?: TxPreset }) {
  const { household, userId, members, cards, transactions, privateTx, removeTx, recurring, reload } = useLedger();
  const [recDone, setRecDone] = useState<string | null>(null);
  const loanItems = useLoanSummaries().filter((i) => !i.loan.closed);
  const [loanId, setLoanId] = useState(tx?.loan_id ?? '');
  const [pPart, setPPart] = useState(tx?.principal_part != null ? String(tx.principal_part) : '');
  const [kind, setKind] = useState<Kind>(tx?.kind ?? preset?.kind ?? 'expense');
  const [business, setBusiness] = useState(tx?.business ?? preset?.business ?? false);
  const [hidden, setHidden] = useState(tx?.private ?? preset?.private ?? false);
  const [amount, setAmount] = useState(tx ? String(tx.amount) : '');
  const [merchant, setMerchant] = useState(tx?.merchant ?? '');
  const [major, setMajor] = useState(tx?.major ?? (preset?.kind === 'income' ? '급여' : '식비'));
  const [minor, setMinor] = useState(tx?.minor ?? '');
  /** 분류 고르는 칸을 펼쳤는지 (새 내역은 처음부터 펼침) */
  const [picking, setPicking] = useState(!tx);
  const [when, setWhen] = useState(toLocalInput(tx?.occurred_at ?? new Date().toISOString()));
  const [owner, setOwner] = useState(tx?.owner_user_id ?? userId);
  const [fixed, setFixed] = useState(tx?.fixed ?? false);
  const [memo, setMemo] = useState(tx?.memo ?? '');
  const [cardId, setCardId] = useState<string>(tx?.card_id ?? '');
  const [inst, setInst] = useState<number>(tx?.installment_months ?? 1);
  const [instInterest, setInstInterest] = useState(tx?.installment_interest ?? false);
  const [tags, setTags] = useState<string[]>(tx?.tags ?? preset?.tags ?? []);
  const [tagDraft, setTagDraft] = useState('');
  const [refundOf, setRefundOf] = useState<string>(tx?.refund_of ?? '');
  const [refundAmt, setRefundAmt] = useState('');
  const [refundDate, setRefundDate] = useState(new Date().toISOString().slice(0, 10));
  const [learn, setLearn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const all = useMemo(() => [...transactions, ...privateTx], [transactions, privateTx]);
  const isMine = owner === userId;
  const groups = kind === 'income' ? INCOME_GROUPS.filter((g) => g.major !== '사업소득') : EXPENSE_GROUPS;
  const group = groups.find((g) => g.major === major);
  const myCards = cards.filter((c) => c.active && (!c.owner_user_id || c.owner_user_id === owner));
  const autoCard = tx ? cardOf({ ...tx, card_id: null }, cards) : undefined;
  const chosenCard = cards.find((c) => c.id === cardId) ?? autoCard;
  const allTags = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of all) for (const g of t.tags ?? []) m.set(g, (m.get(g) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  }, [all]);
  const refunds = tx ? all.filter((t) => t.refund_of === tx.id) : [];
  const refundTotal = refunds.reduce((a, t) => a + t.amount, 0);
  const refundCandidates = useMemo(
    () =>
      kind === 'refund'
        ? all
            .filter((t) => t.kind === 'expense' && t.owner_user_id === owner)
            .filter((t) => !merchant.trim() || t.merchant.includes(merchant.trim()) || merchant.includes(t.merchant))
            .slice(0, 30)
        : [],
    [kind, all, owner, merchant],
  );

  const pickMajor = (m: string) => {
    setMajor(m);
    setMinor('');
    if (kind === 'expense') setFixed(!!groupOf(m).fixed);
    // 소분류가 없으면 바로 접기
    if (!groupOf(m, kind === 'income' ? 'income' : 'expense').items.length) setPicking(false);
  };

  const onMerchantBlur = () => {
    if (tx || kind !== 'expense' || business || !merchant.trim()) return;
    const c = categorize(merchant);
    if (c.major !== '미분류') {
      setMajor(c.major);
      setMinor(c.minor ?? '');
      setFixed(c.fixed);
    }
  };

  const addTag = (raw: string) => {
    const t = raw.replace(/^#/, '').replace(/,/g, '').trim();
    if (t && !tags.includes(t)) setTags([...tags, t]);
    setTagDraft('');
  };
  const onTagKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(tagDraft);
    }
  };

  const finalMajor = () => {
    if (kind === 'transfer') return tx?.kind === 'transfer' ? tx.major : '이체';
    if (business && kind === 'expense') return BUSINESS_EXPENSE;
    if (business && kind === 'income') return BUSINESS_INCOME;
    if (kind === 'refund') {
      const orig = all.find((t) => t.id === refundOf);
      return orig?.major ?? major;
    }
    return major;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!household) return;
    if (kind === 'repayment') return saveRepayment();
    const n = Number(amount.replace(/[^0-9]/g, ''));
    if (!n) return setError('금액을 입력해 주세요');
    if (hidden && !isMine) return setError('숨김은 본인 거래에만 쓸 수 있어요');
    setBusy(true);
    setError(null);
    try {
      const orig = kind === 'refund' ? all.find((t) => t.id === refundOf) : undefined;
      const isExpenseLike = kind === 'expense' || kind === 'refund';
      await saveTransaction(
        household.id,
        {
          kind,
          amount: n,
          merchant: merchant.trim(),
          major: finalMajor(),
          minor: business || kind === 'transfer' ? null : kind === 'refund' ? orig?.minor ?? (minor || null) : minor || null,
          occurred_at: new Date(when).toISOString(),
          owner_user_id: owner,
          scope: tx?.scope ?? 'shared',
          fixed: kind === 'expense' && !business ? fixed : false,
          memo: memo.trim() || null,
          method: tx?.method ?? null,
          source: tx?.source ?? 'manual',
          private: isExpenseLike && !business && hidden,
          business: (kind === 'expense' || kind === 'income' || kind === 'refund') && business,
          card_id: isExpenseLike ? cardId || null : null,
          installment_months: kind === 'expense' && inst > 1 ? inst : null,
          installment_interest: kind === 'expense' && inst > 1 && instInterest,
          tags,
          refund_of: kind === 'refund' ? refundOf || null : null,
        },
        tx?.id,
      );
      // 분류·종류를 바꿨으면 같은 가맹점(받는 사람)은 다음부터 그대로
      const m = merchant.trim();
      if (learn && m && !business && (kind === 'expense' || kind === 'income' || kind === 'transfer')) {
        const kindChanged = !!tx && tx.kind !== kind;
        const catChanged = !tx || tx.major !== major || tx.minor !== (minor || null);
        if (kindChanged || (kind !== 'transfer' && catChanged)) {
          await learnMerchant(
            household.id,
            m,
            kind === 'transfer' ? '이체' : major,
            kind === 'transfer' ? null : minor || null,
            kind === 'expense' ? fixed : false,
            kindChanged || kind === 'income' ? kind : null,
          );
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장 실패');
    } finally {
      setBusy(false);
    }
  };

  /** 고른 대출의 가장 가까운 회차 비율로 원금/이자 나누기 */
  const splitFor = (id: string) => {
    const item = loanItems.find((i) => i.loan.id === id);
    const n = Number(amount.replace(/[^0-9]/g, ''));
    if (!item || !n) return;
    // 남은 원금 × 금리 × 지난 납부일부터 날수 로 이자를 추정 (은행 앱 숫자가 있으면 고쳐 쓰면 됨)
    setPPart(String(estimateSplit(item.loan, item.s, n, when.slice(0, 10)).principal));
  };

  const saveRepayment = async () => {
    const item = loanItems.find((i) => i.loan.id === loanId);
    const n = Number(amount.replace(/[^0-9]/g, ''));
    const p = Math.min(n, Number(pPart.replace(/[^0-9]/g, '')) || 0);
    if (!household || !item || !n) return setError('대출과 금액을 확인해 주세요');
    setBusy(true);
    try {
      await recordRepayment(household.id, item.loan, {
        date: when.slice(0, 10),
        principal: p,
        interest: n - p,
        owner,
        existingTxId: tx?.id,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장 실패');
    } finally {
      setBusy(false);
    }
  };

  const doRefund = async () => {
    if (!tx) return;
    const n = Number(refundAmt.replace(/[^0-9]/g, ''));
    if (!n) return;
    if (n > tx.amount - refundTotal) return setError('결제 금액보다 많이 환불할 수 없어요');
    setBusy(true);
    try {
      await addRefund(tx, n, refundDate);
      setRefundAmt('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '환불 저장 실패');
    } finally {
      setBusy(false);
    }
  };

  // 같은 이름의 반복 거래가 이미 있는지
  const sameRule = recurring.find((r) => r.active && r.kind === 'expense' && r.name.replace(/\s+/g, '') === merchant.trim().replace(/\s+/g, ''));

  /** 이 내역으로 매달 반복 거래 만들기. 이 내역이 있는 달은 이미 있으니 다음 달부터 */
  const makeRecurring = async () => {
    if (!household || !tx) return;
    const n = Number(amount.replace(/[^0-9]/g, ''));
    const d = new Date(when);
    const day = d.getDate();
    if (tx.source !== 'manual' && !confirm('이 결제는 이미 알림·엑셀로 자동 기록돼요. 등록하면 매달 같은 돈이 두 번 적혀요. 그래도 등록할까요?')) return;
    const now = new Date();
    const base = d > now ? d : now;
    const start = new Date(base.getFullYear(), base.getMonth() + 1, 1);
    const startMonth = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`;
    setBusy(true);
    setError(null);
    try {
      await saveRecurring(household.id, {
        owner_user_id: owner,
        name: merchant.trim(),
        kind: 'expense',
        amount: n,
        major,
        minor: minor || null,
        day_of_month: day,
        fixed: true,
        business: false,
        start_month: startMonth,
        end_month: null,
        active: true,
      });
      await reload();
      setRecDone(`${start.getMonth() + 1}월부터 매달 ${day}일에 ${n.toLocaleString('ko-KR')}원이 자동으로 들어가요. 더보기 › 반복 거래에서 고칠 수 있어요.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '반복 거래를 만들지 못했어요');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!tx || !confirm('이 내역을 삭제할까요?')) return;
    setBusy(true);
    try {
      await deleteTransaction(tx.id);
      removeTx(tx.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const kinds: [Kind, string][] = [
    ['expense', '지출'],
    ['income', '수입'],
    ['transfer', '이체'],
    ...(loanItems.length || kind === 'repayment' ? ([['repayment', '대출상환']] as [Kind, string][]) : []),
    ...(kind === 'refund' ? ([['refund', '환불']] as [Kind, string][]) : []),
  ];

  const amountNum = Number(amount) || 0;

  return (
    <Modal title={tx ? '내역 수정' : business ? '사업 내역 추가' : hidden ? '용돈 지출 추가' : '내역 추가'} onClose={onClose}>
      <form onSubmit={submit} className="form">
        <div className="segmented">
          {kinds.map(([v, l]) => (
            <button
              type="button"
              key={v}
              className={kind === v ? 'active' : ''}
              onClick={() => {
                if (v === kind) return;
                setKind(v);
                if (v === 'repayment') {
                  const first = loanId || loanItems[0]?.loan.id || '';
                  setLoanId(first);
                  if (first) splitFor(first);
                }
                setMajor(v === 'income' ? '급여' : v === 'expense' ? '식비' : v === 'repayment' ? '대출상환' : '이체');
                setMinor('');
              }}
            >
              {l}
            </button>
          ))}
        </div>

        <label>
          금액
          <div className="amount-input">
            <input
              inputMode="numeric"
              value={amount ? Number(amount.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : ''}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="0"
              autoFocus={!tx}
            />
            <span className="amount-suffix">원</span>
          </div>
        </label>

        <label>
          {kind === 'income' ? '어디서' : kind === 'transfer' ? '받는 사람·내용' : '가맹점'}
          <input value={merchant} onChange={(e) => setMerchant(e.target.value)} onBlur={onMerchantBlur} placeholder="예: 스타벅스" />
        </label>

        {(kind === 'expense' || kind === 'income') && (
          <label className="checkbox-row">
            <input type="checkbox" checked={business} onChange={(e) => setBusiness(e.target.checked)} />
            사업 {kind === 'income' ? '매출' : '지출'} (가정과 따로, 가정에는 순이익만)
          </label>
        )}

        {kind === 'repayment' && (
          <div className="loan-variable-box">
            <p className="muted small" style={{ margin: 0 }}>
              대출 상환은 지출이 아니에요. 원금은 빚이 줄어드는 것, 이자만 금융비용으로 따로 보여요.
            </p>
            <label>
              어떤 대출
              <select
                value={loanId}
                onChange={(e) => {
                  setLoanId(e.target.value);
                  splitFor(e.target.value);
                }}
              >
                <option value="">선택</option>
                {loanItems.map((i) => (
                  <option key={i.loan.id} value={i.loan.id}>
                    {i.loan.name} {i.loan.lender ? `(${i.loan.lender})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-row">
              <label>
                원금
                <input
                  inputMode="numeric"
                  value={pPart ? Number(pPart.replace(/[^0-9]/g, '')).toLocaleString('ko-KR') : ''}
                  onChange={(e) => setPPart(e.target.value.replace(/[^0-9]/g, ''))}
                />
              </label>
              <label>
                이자
                <input readOnly value={Math.max(0, amountNum - (Number(pPart) || 0)).toLocaleString('ko-KR')} />
              </label>
            </div>
          </div>
        )}

        {kind === 'refund' && (
          <label>
            원래 결제
            <select value={refundOf} onChange={(e) => setRefundOf(e.target.value)}>
              <option value="">연결 안 함</option>
              {refundCandidates.map((t) => (
                <option key={t.id} value={t.id}>
                  {localYmd(t.occurred_at).slice(5)} {t.merchant} {formatKRWBare(t.amount)}원
                </option>
              ))}
            </select>
          </label>
        )}

        {(kind === 'expense' || kind === 'income') && !business && (
          <>
            <div className="field-label">분류</div>
            <button type="button" className="cat-pick-summary" onClick={() => setPicking(!picking)}>
              <span className="legend-dot" style={{ background: colorOf(major, kind === 'income' ? 'income' : 'expense') }} />
              <span className="cat-pick-name">
                {major}
                {minor ? <span className="muted"> › {minor}</span> : null}
              </span>
              <span className="link-btn">{picking ? '접기' : '바꾸기'}</span>
            </button>
            {picking && (
              <div className="cat-pick">
                <div className="cat-pick-label">대분류</div>
                <div className="cat-pick-grid">
                  {groups.map((g) => (
                    <button
                      type="button"
                      key={g.major}
                      className={`cat-pick-btn ${major === g.major ? 'active' : ''}`}
                      onClick={() => pickMajor(g.major)}
                    >
                      <span className="legend-dot" style={{ background: g.color }} />
                      {g.major}
                    </button>
                  ))}
                </div>
                {group && group.items.length > 0 && (
                  <>
                    <div className="cat-pick-label">{major} 소분류</div>
                    <div className="cat-pick-grid">
                      <button type="button" className={`cat-pick-btn ${!minor ? 'active' : ''}`} onClick={() => (setMinor(''), setPicking(false))}>
                        선택 안 함
                      </button>
                      {group.items.map((m) => (
                        <button
                          type="button"
                          key={m}
                          className={`cat-pick-btn ${minor === m ? 'active' : ''}`}
                          onClick={() => (setMinor(m), setPicking(false))}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </>
        )}

        <label>
          날짜·시간
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>

        {members.length > 1 && !hidden && (
          <>
            <div className="field-label">누가</div>
            <div className="segmented">
              {members.map((m) => (
                <button type="button" key={m.user_id} className={owner === m.user_id ? 'active' : ''} onClick={() => setOwner(m.user_id)}>
                  {m.display_name}
                </button>
              ))}
            </div>
          </>
        )}

        {(kind === 'expense' || kind === 'refund') && cards.length > 0 && (
          <label>
            카드
            <select value={cardId} onChange={(e) => setCardId(e.target.value)}>
              <option value="">{autoCard ? `자동: ${autoCard.name}` : '카드 아님 (현금·계좌)'}</option>
              {myCards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.card_type === 'credit' ? '신용' : '체크'})
                </option>
              ))}
            </select>
          </label>
        )}

        {kind === 'expense' && (!chosenCard || chosenCard.card_type === 'credit') && (
          <>
            <div className="field-label">결제 방식</div>
            <div className="quick-chips">
              <button type="button" className={`quick-chip ${inst <= 1 ? 'active' : ''}`} onClick={() => setInst(1)}>
                일시불
              </button>
              {INSTALLMENT_CHOICES.map((n) => (
                <button type="button" key={n} className={`quick-chip ${inst === n ? 'active' : ''}`} onClick={() => setInst(n)}>
                  {n}개월
                </button>
              ))}
            </div>
            {inst > 1 && (
              <div className="loan-variable-box" style={{ gap: 6 }}>
                <div className="segmented">
                  <button type="button" className={!instInterest ? 'active' : ''} onClick={() => setInstInterest(false)}>
                    무이자
                  </button>
                  <button type="button" className={instInterest ? 'active' : ''} onClick={() => setInstInterest(true)}>
                    유이자
                  </button>
                </div>
                <p className="muted small" style={{ margin: 0 }}>
                  소비는 이날 전액({formatKRWBare(amountNum)}원)으로 잡고, 카드값은 {inst}번에 나눠 월{' '}
                  {formatKRWBare(Math.floor(amountNum / inst))}원씩 예정으로 보여줘요.
                  {instInterest ? ' 할부 수수료는 카드 명세서에서 확인해 주세요.' : ''}
                </p>
              </div>
            )}
          </>
        )}

        {kind === 'expense' && !business && (
          <label className="checkbox-row">
            <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
            고정비 (매달 나가는 돈)
          </label>
        )}
        {kind === 'expense' && !business && fixed && tx && !tx.recurring_id && (
          <div className="rec-offer">
            {recDone ? (
              <span className="small">✅ {recDone}</span>
            ) : sameRule ? (
              <span className="muted small">"{sameRule.name}" 반복 거래에 이미 있어요 (매달 {sameRule.day_of_month}일).</span>
            ) : (
              <>
                <button type="button" className="btn block" onClick={makeRecurring} disabled={busy || !merchant.trim() || !(Number(amount.replace(/[^0-9]/g, '')) > 0)}>
                  <Repeat size={16} /> 매달 반복 거래로 등록
                </button>
                <span className="muted small">
                  등록하면 다음 달부터 매달 {new Date(when).getDate()}일에 이 금액이 내역에 저절로 적혀요. 결제 알림이 안 오는 자동이체(관리비, 학원비 등)에 쓰세요.
                </span>
                {tx.source !== 'manual' && (
                  <span className="small neg">
                    ⚠️ 이 결제는 {tx.source === 'notification' ? '결제 알림으로' : '엑셀 가져오기로'} 이미 자동 기록됐어요. 다음 달에도 그렇게 들어오니, 등록하면 같은 돈이 두 번 적혀요.
                  </span>
                )}
              </>
            )}
          </div>
        )}

        {(kind === 'expense' || kind === 'refund') && !business && isMine && (
          <label className="checkbox-row">
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
            <span>
              <EyeOff size={13} style={{ verticalAlign: -2 }} /> 개인 용돈으로 사용 (공동 내역에서 숨기기)
            </span>
          </label>
        )}
        {hidden && (
          <p className="muted small" style={{ margin: '-6px 0 0' }}>
            상대에게는 이 거래가 보이지 않고, 가족 지출 합계에서도 빠져요(용돈 지급으로 이미 잡혀 있어서). 내 용돈 화면에서만 보여요.
          </p>
        )}

        {kind === 'expense' && merchant.trim() && !business && (
          <label className="checkbox-row">
            <input type="checkbox" checked={learn} onChange={(e) => setLearn(e.target.checked)} />
            "{merchant.trim()}"은(는) 다음부터 이 카테고리{tx?.kind === 'transfer' ? '의 지출' : ''}로
          </label>
        )}
        {(kind === 'transfer' || kind === 'income') && tx && tx.kind !== kind && merchant.trim() && (
          <label className="checkbox-row">
            <input type="checkbox" checked={learn} onChange={(e) => setLearn(e.target.checked)} />
            "{merchant.trim()}"은(는) 다음부터 {kind === 'transfer' ? '이체' : '수입'}로
          </label>
        )}
        {kind === 'expense' && tx?.kind === 'transfer' && (
          <p className="muted small" style={{ margin: '-6px 0 0' }}>
            이체를 지출로 바꾸면 같은 받는 사람에게 보내는 돈은 다음부터 지출로 들어와요 (관리비·월세 등).
          </p>
        )}

        <div className="field-label">태그</div>
        <div className="tag-box">
          {tags.map((t) => (
            <span key={t} className="tag-chip">
              #{t}
              <button type="button" onClick={() => setTags(tags.filter((x) => x !== t))} aria-label={`${t} 태그 빼기`}>
                <X size={11} />
              </button>
            </span>
          ))}
          <input
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={onTagKey}
            onBlur={() => tagDraft && addTag(tagDraft)}
            placeholder={tags.length ? '' : '예: 제주여행 (엔터로 추가)'}
          />
        </div>
        {allTags.filter((t) => !tags.includes(t)).length > 0 && (
          <div className="quick-chips">
            {allTags
              .filter((t) => !tags.includes(t))
              .slice(0, 8)
              .map((t) => (
                <button type="button" key={t} className="quick-chip small" onClick={() => addTag(t)}>
                  #{t}
                </button>
              ))}
          </div>
        )}

        <label>
          메모
          <input value={memo} onChange={(e) => setMemo(e.target.value)} />
        </label>

        {tx && tx.kind === 'expense' && (
          <div className="loan-variable-box" style={{ gap: 6 }}>
            <div className="field-label" style={{ margin: 0 }}>
              <Undo2 size={13} style={{ verticalAlign: -2 }} /> 환불
              {refundTotal > 0 && (
                <span className="muted">
                  {' '}
                  · 환불 {formatKRWBare(refundTotal)}원 → 실제 쓴 돈 <b>{formatKRWBare(tx.amount - refundTotal)}원</b>
                </span>
              )}
            </div>
            {refunds.map((r) => (
              <div key={r.id} className="cut-row" style={{ fontSize: 12.5 }}>
                <span className="muted">{localYmd(r.occurred_at)}</span>
                <span className="cut-name">환불</span>
                <b className="tabular">{formatKRWBare(r.amount)}</b>
              </div>
            ))}
            {refundTotal < tx.amount && (
              <div className="form-row">
                <input type="date" value={refundDate} onChange={(e) => setRefundDate(e.target.value)} />
                <input
                  inputMode="numeric"
                  value={refundAmt ? Number(refundAmt).toLocaleString('ko-KR') : ''}
                  onChange={(e) => setRefundAmt(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="환불 금액"
                />
                <button type="button" className="btn" onClick={doRefund} disabled={busy || !refundAmt}>
                  추가
                </button>
              </div>
            )}
          </div>
        )}

        {tx?.raw && (
          <details className="raw-box">
            <summary>받은 알림 원문</summary>
            <pre>{tx.raw}</pre>
          </details>
        )}

        {error && <div className="error">{error}</div>}
        <div className="form-actions">
          {tx && (
            <button type="button" className="btn" style={{ color: 'var(--neg)' }} onClick={remove} disabled={busy}>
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
