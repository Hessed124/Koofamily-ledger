import { useMemo, useState } from 'react';
import { Bell, Briefcase, EyeOff, FileSpreadsheet, Pencil, Plus, Repeat, Search } from 'lucide-react';
import { useLedger } from '../data';
import { colorOf } from '../../supabase/functions/_shared/categories.ts';
import { Transaction } from '../types';
import { formatDay, formatKRWBare, formatTime, txMonth } from '../utils';
import { MonthNav, ScreenProps } from './MonthNav';
import { TransactionForm } from './TransactionForm';
import { ExcelImportModal } from './ExcelImportModal';

const SOURCE_ICON = { notification: Bell, banksalad: FileSpreadsheet, manual: Pencil } as const;

/** 지출 합계 (환불 빼고, 사업·숨김 제외) */
export function spendOf(list: Transaction[]): number {
  return list.reduce((a, t) => (t.business || t.private ? a : t.kind === 'expense' ? a + t.amount : t.kind === 'refund' ? a - t.amount : a), 0);
}

export function TxRow({ t, onClick, refunded }: { t: Transaction; onClick?: () => void; refunded?: number }) {
  const { members } = useLedger();
  const owner = members.find((m) => m.user_id === t.owner_user_id);
  const SrcIcon = t.recurring_id ? Repeat : SOURCE_ICON[t.source];
  const sign =
    t.kind === 'income' || t.kind === 'refund' ? '+' : t.kind === 'expense' || t.kind === 'repayment' ? '−' : '';
  const dot =
    t.kind === 'income' ? 'var(--pos)' : t.kind === 'repayment' ? '#4A6A8A' : t.kind === 'transfer' ? '#B5A898' : t.business ? '#6E6A8F' : colorOf(t.major);
  const meta =
    t.kind === 'repayment'
      ? `대출상환 · 원금 ${formatKRWBare(t.principal_part ?? 0)} · 이자 ${formatKRWBare(t.interest_part ?? 0)}`
      : t.kind === 'refund'
        ? `환불 · ${t.major} · ${formatTime(t.occurred_at)}`
        : `${t.major}${t.minor ? ` · ${t.minor}` : ''} · ${formatTime(t.occurred_at)}`;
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
  }, [transactions, month, filter, query, userId, tag]);

  const byDay = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of list) {
      const d = formatDay(t.occurred_at);
      m.set(d, [...(m.get(d) ?? []), t]);
    }
    return [...m.entries()];
  }, [list]);

  const total = spendOf(list);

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
          {tag ? '이 태그의 내역이 없어요.' : '이 달의 내역이 없어요.'}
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
