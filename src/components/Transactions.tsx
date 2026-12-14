import { useEffect, useMemo, useState } from 'react';
import { Bell, Briefcase, EyeOff, FileSpreadsheet, Pencil, Plus, Repeat, Search, X } from 'lucide-react';
import { useLedger } from '../data';
import { EXPENSE_GROUPS, INCOME_GROUPS, colorOf } from '../../supabase/functions/_shared/categories.ts';
import { localYmd } from '../lib/loanStatus';
import { Transaction } from '../types';
import { formatDay, formatKRWBare, formatTime, txMonth } from '../utils';
import { MonthNav, ScreenProps } from './MonthNav';
import { TransactionForm } from './TransactionForm';
import { ExcelImportModal } from './ExcelImportModal';

const SOURCE_ICON = { notification: Bell, banksalad: FileSpreadsheet, manual: Pencil } as const;

/** 지출 합계 (환불 빼고, 사업·숨김 제외) */
/** 그 달의 마지막 날 (YYYY-MM-DD) */
function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

export function spendOf(list: Transaction[]): number {
  return list.reduce((a, t) => (t.business || t.private ? a : t.kind === 'expense' ? a + t.amount : t.kind === 'refund' ? a - t.amount : a), 0);
}

export function TxRow({ t, onClick, refunded }: { t: Transaction; onClick?: () => void; refunded?: number }) {
  const { members, cards } = useLedger();
  const owner = members.find((m) => m.user_id === t.owner_user_id);
  // 어느 카드·계좌로 나갔는지: 엑셀의 결제수단, 없으면 연결된 카드 이름
  const via = t.method || cards.find((c) => c.id === t.card_id)?.name || '';
  // 뱅크샐러드가 시각 없이 날짜만 준 내역(00:00:00)은 시각을 숨긴다
  const time = new Date(t.occurred_at).getSeconds() === 0 && formatTime(t.occurred_at) === '00:00' ? '' : formatTime(t.occurred_at);
  const tail = `${via ? ` | ${via}` : ''}${time ? ` · ${time}` : ''}`;
  const SrcIcon = t.recurring_id ? Repeat : SOURCE_ICON[t.source];
  const sign =
    t.kind === 'income' || t.kind === 'refund' ? '+' : t.kind === 'expense' || t.kind === 'repayment' ? '−' : '';
  const dot =
    t.kind === 'income' ? 'var(--pos)' : t.kind === 'repayment' ? '#4A6A8A' : t.kind === 'transfer' ? '#B5A898' : t.business ? '#6E6A8F' : colorOf(t.major);
  const meta =
    t.kind === 'repayment'
      ? `대출상환 · 원금 ${formatKRWBare(t.principal_part ?? 0)} · 이자 ${formatKRWBare(t.interest_part ?? 0)}`
      : t.kind === 'refund'
        ? `환불 · ${t.major}${tail}`
        : `${t.major}${t.minor ? ` · ${t.minor}` : ''}${tail}`;
  return (
    <div className="list-item" onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }}>
      <span className="cat-dot" style={{ background: dot }}>
        {t.kind === 'repayment' ? '대' : t.kind === 'refund' ? '환' : t.business ? '사' : t.major.slice(0, 1)}
      </span>
      <div className="item-main">
        <div className="item-title">
          {t.merchant || t.minor || t.major}
          {t.fixed && t.kind === 'expense' && <span className="badge">고정</span>}
          {(t.installment_months ?? 1) > 1 && <span className="badge">{t.installment_months}개월 할부</span>}
          {t.business && (
            <span className="badge">
              <Briefcase size={10} /> 사업
            </span>
          )}
          {t.private && (
            <span className="badge">
              <EyeOff size={10} /> 용돈
            </span>
          )}
        </div>
        <div className="item-meta">
          {meta}
          {owner && (
            <span className="owner-chip" style={{ color: owner.color }}>
              {owner.display_name}
            </span>
          )}
          <SrcIcon size={11} style={{ marginLeft: 4, opacity: 0.5 }} />
        </div>
        {(t.tags?.length ?? 0) > 0 && (
          <div className="item-tags">
            {t.tags!.map((g) => (
              <span key={g}>#{g}</span>
            ))}
          </div>
        )}
      </div>
      <div
        className={`item-amount tabular ${t.kind === 'income' || t.kind === 'refund' ? 'pos' : t.kind === 'transfer' || t.kind === 'repayment' ? 'muted' : ''}`}
      >
        {sign}
        {formatKRWBare(t.amount)}
        {!!refunded && <small className="refunded">환불 −{formatKRWBare(refunded)}</small>}
      </div>
    </div>
  );
}

type Filter = 'all' | 'expense' | 'income' | 'repayment' | 'transfer' | 'installment' | 'business' | 'mine' | 'partner' | 'unclassified';

export function Transactions({ month, setMonth, initialTag }: ScreenProps & { initialTag?: string }) {
  const { transactions, userId } = useLedger();
  const [filter, setFilter] = useState<Filter>('all');
  const [tag, setTag] = useState<string | null>(initialTag ?? null);
  const [query, setQuery] = useState('');
  // 날짜: 하루(from 만) 또는 기간(from~to). 비우면 이 달 전체
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // 분류: "expense|식비" 처럼 종류|대분류
  const [cat, setCat] = useState('');
  const [sub, setSub] = useState('');
  // 달을 넘기면 고른 날짜는 풀기
  useEffect(() => {
    setFrom('');
    setTo('');
  }, [month]);
  const [editing, setEditing] = useState<Transaction | null | 'new'>(null);
  const [importing, setImporting] = useState(false);

  const refundsOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of transactions) if (t.kind === 'refund' && t.refund_of) m.set(t.refund_of, (m.get(t.refund_of) ?? 0) + t.amount);
    return m;
  }, [transactions]);

  const monthTags = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of transactions) if (txMonth(t.occurred_at) === month) for (const g of t.tags ?? []) m.set(g, (m.get(g) ?? 0) + 1);
    return [...m.keys()];
  }, [transactions, month]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions.filter((t) => {
      // 태그로 볼 때는 달과 상관없이 전부
      if (tag) {
        if (!(t.tags ?? []).includes(tag)) return false;
      } else if (txMonth(t.occurred_at) !== month) return false;
      if (from) {
        const d = localYmd(t.occurred_at);
        if (d < from || d > (to || from)) return false;
      }
      if (cat) {
        const [ck, cm] = cat.split('|');
        const tk = t.kind === 'income' ? 'income' : t.kind === 'expense' || t.kind === 'refund' ? 'expense' : null;
        if (tk !== ck || t.business || t.major !== cm) return false;
        if (sub && (sub === '-' ? !!t.minor : t.minor !== sub)) return false;
      }
      if (filter === 'expense' && (t.kind !== 'expense' || t.business)) return false;
      if (filter === 'income' && (t.kind !== 'income' || t.business)) return false;
      if (filter === 'repayment' && t.kind !== 'repayment') return false;
      if (filter === 'transfer' && t.kind !== 'transfer') return false;
      if (filter === 'installment' && (t.installment_months ?? 1) <= 1) return false;
      if (filter === 'business' && !t.business) return false;
      if (filter === 'mine' && t.owner_user_id !== userId) return false;
      if (filter === 'partner' && t.owner_user_id === userId) return false;
      if (filter === 'unclassified' && t.major !== '미분류') return false;
      if (q && !`${t.merchant} ${t.major} ${t.minor ?? ''} ${t.memo ?? ''} ${(t.tags ?? []).join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [transactions, month, filter, query, userId, tag, from, to, cat, sub]);

  const byDay = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of list) {
      const d = formatDay(t.occurred_at);
      m.set(d, [...(m.get(d) ?? []), t]);
    }
    return [...m.entries()];
  }, [list]);

  const total = spendOf(list);
  const catGroup = cat
    ? (cat.startsWith('income|') ? INCOME_GROUPS : EXPENSE_GROUPS).find((g) => g.major === cat.split('|')[1])
    : undefined;

  return (
    <div className="screen">
      <div className="screen-header">
        <h1 className="serif">내역</h1>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn" onClick={() => setImporting(true)}>
            <FileSpreadsheet size={16} /> 뱅크샐러드
          </button>
          <button className="btn primary" onClick={() => setEditing('new')}>
            <Plus size={16} /> 추가
          </button>
        </div>
      </div>
      {tag ? (
        <div className="tag-head">
          <b>#{tag}</b> 전체 기간
          <button className="link-btn" onClick={() => setTag(null)}>
            태그 해제
          </button>
        </div>
      ) : (
        <MonthNav month={month} setMonth={setMonth} />
      )}

      <div className="search-bar">
        <Search size={16} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="가맹점·카테고리·메모·태그 검색" />
      </div>

      <div className="tx-pickers">
        <input
          type="date"
          aria-label="날짜"
          value={from}
          min={tag ? undefined : `${month}-01`}
          max={tag ? undefined : monthEnd(month)}
          onChange={(e) => {
            setFrom(e.target.value);
            if (to && e.target.value > to) setTo('');
          }}
        />
        {from && (
          <input type="date" aria-label="까지" value={to} min={from} max={tag ? undefined : monthEnd(month)} onChange={(e) => setTo(e.target.value)} />
        )}
        <select
          aria-label="분류"
          value={cat}
          onChange={(e) => {
            setCat(e.target.value);
            setSub('');
          }}
        >
          <option value="">분류 전체</option>
          <optgroup label="지출">
            {EXPENSE_GROUPS.map((g) => (
              <option key={g.major} value={`expense|${g.major}`}>
                {g.major}
              </option>
            ))}
          </optgroup>
          <optgroup label="수입">
            {INCOME_GROUPS.map((g) => (
              <option key={g.major} value={`income|${g.major}`}>
                {g.major}
              </option>
            ))}
          </optgroup>
        </select>
        {catGroup && catGroup.items.length > 0 && (
          <select aria-label="소분류" value={sub} onChange={(e) => setSub(e.target.value)}>
            <option value="">소분류 전체</option>
            {catGroup.items.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
            <option value="-">소분류 없음</option>
          </select>
        )}
      </div>
      {(from || cat) && (
        <div className="filter-bar">
          {from && (
            <button className="picker-chip" onClick={() => (setFrom(''), setTo(''))}>
              {from.slice(5).replace('-', '/')}
              {to && to !== from ? ` ~ ${to.slice(5).replace('-', '/')}` : ''} <X size={12} />
            </button>
          )}
          {cat && (
            <button className="picker-chip" onClick={() => (setCat(''), setSub(''))}>
              {cat.split('|')[1]}
              {sub ? ` › ${sub === '-' ? '소분류 없음' : sub}` : ''} <X size={12} />
            </button>
          )}
        </div>
      )}

      <div className="filter-bar">
        {(
          [
            ['all', '전체'],
            ['expense', '지출'],
            ['income', '수입'],
            ['transfer', '이체'],
            ['installment', '할부'],
            ['repayment', '대출상환'],
            ['business', '사업'],
            ['mine', '내 것'],
            ['partner', '배우자'],
            ['unclassified', '미분류'],
          ] as [Filter, string][]
        ).map(([v, l]) => (
          <button key={v} className={filter === v ? 'active' : ''} onClick={() => setFilter(v)}>
            {l}
          </button>
        ))}
      </div>
      {!tag && monthTags.length > 0 && (
        <div className="filter-bar">
          {monthTags.map((g) => (
            <button key={g} onClick={() => setTag(g)}>
              #{g}
            </button>
          ))}
        </div>
      )}

      <div className="card" style={{ padding: 12 }}>
        <div className="metric">
          <span>{list.length}건 · 지출 합계{list.some((t) => t.kind === 'refund') ? ' (환불 반영)' : ''}</span>
          <strong className="neg">− ₩ {formatKRWBare(total)}</strong>
        </div>
      </div>

      {byDay.length === 0 ? (
        <div className="empty">
          {from || cat ? '고른 날짜·분류의 내역이 없어요.' : tag ? '이 태그의 내역이 없어요.' : '이 달의 내역이 없어요.'}
          <br />
          <button className="btn" style={{ marginTop: 12 }} onClick={() => setImporting(true)}>
            <FileSpreadsheet size={16} /> 뱅크샐러드 내역 가져오기
          </button>
        </div>
      ) : (
        byDay.map(([day, items]) => (
          <div key={day} className="day-group">
            <div className="day-header">
              <span>{day}</span>
              <span className="tabular muted">−{formatKRWBare(spendOf(items))}</span>
            </div>
            <div className="list">
              {items.map((t) => (
                <TxRow key={t.id} t={t} refunded={refundsOf.get(t.id)} onClick={() => setEditing(t)} />
              ))}
            </div>
          </div>
        ))
      )}

      {importing && <ExcelImportModal onClose={() => setImporting(false)} />}
      {editing && <TransactionForm tx={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
