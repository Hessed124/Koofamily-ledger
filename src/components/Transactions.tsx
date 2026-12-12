import { useMemo, useState } from 'react';
import { Bell, FileSpreadsheet, Pencil, Plus, Search } from 'lucide-react';
import { useLedger } from '../data';
import { colorOf } from '../../supabase/functions/_shared/categories.ts';
import { Transaction } from '../types';
import { formatDay, formatKRWBare, formatTime, txMonth } from '../utils';
import { MonthNav, ScreenProps } from './MonthNav';
import { TransactionForm } from './TransactionForm';
import { ExcelImportModal } from './ExcelImportModal';

const SOURCE_ICON = { notification: Bell, banksalad: FileSpreadsheet, manual: Pencil } as const;

export function TxRow({ t, onClick }: { t: Transaction; onClick?: () => void }) {
  const { members } = useLedger();
  const owner = members.find((m) => m.user_id === t.owner_user_id);
  const SrcIcon = SOURCE_ICON[t.source];
  const sign = t.kind === 'income' ? '+' : t.kind === 'expense' || t.kind === 'repayment' ? '−' : '';
  return (
    <div className="list-item" onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }}>
      <span
        className="cat-dot"
        style={{ background: t.kind === 'income' ? 'var(--pos)' : t.kind === 'repayment' ? '#4A6A8A' : colorOf(t.major) }}
      >
        {t.kind === 'repayment' ? '대' : t.major.slice(0, 1)}
      </span>
      <div className="item-main">
        <div className="item-title">
          {t.merchant || t.minor || t.major}
          {t.fixed && <span className="badge">고정</span>}
        </div>
        <div className="item-meta">
          {t.kind === 'repayment'
            ? `대출상환 · 원금 ${formatKRWBare(t.principal_part ?? 0)} · 이자 ${formatKRWBare(t.interest_part ?? 0)}`
            : `${t.major}${t.minor ? ` · ${t.minor}` : ''} · ${formatTime(t.occurred_at)}`}
          {owner && (
            <span className="owner-chip" style={{ color: owner.color }}>
              {owner.display_name}
            </span>
          )}
          <SrcIcon size={11} style={{ marginLeft: 4, opacity: 0.5 }} />
        </div>
      </div>
      <div className={`item-amount tabular ${t.kind === 'income' ? 'pos' : t.kind === 'transfer' || t.kind === 'repayment' ? 'muted' : ''}`}>
        {sign}
        {formatKRWBare(t.amount)}
      </div>
    </div>
  );
}

type Filter = 'all' | 'expense' | 'income' | 'repayment' | 'mine' | 'partner' | 'unclassified';

export function Transactions({ month, setMonth }: ScreenProps) {
  const { transactions, userId } = useLedger();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Transaction | null | 'new'>(null);
  const [importing, setImporting] = useState(false);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions.filter((t) => {
      if (txMonth(t.occurred_at) !== month) return false;
      if (filter === 'expense' && t.kind !== 'expense') return false;
      if (filter === 'income' && t.kind !== 'income') return false;
      if (filter === 'repayment' && t.kind !== 'repayment') return false;
      if (filter === 'mine' && t.owner_user_id !== userId) return false;
      if (filter === 'partner' && t.owner_user_id === userId) return false;
      if (filter === 'unclassified' && t.major !== '미분류') return false;
      if (q && !`${t.merchant} ${t.major} ${t.minor ?? ''} ${t.memo ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [transactions, month, filter, query, userId]);

  const byDay = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of list) {
      const d = formatDay(t.occurred_at);
      m.set(d, [...(m.get(d) ?? []), t]);
    }
    return [...m.entries()];
  }, [list]);

  const total = list.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0);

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
      <MonthNav month={month} setMonth={setMonth} />

      <div className="search-bar">
        <Search size={16} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="가맹점·카테고리·메모 검색" />
      </div>

      <div className="filter-bar">
        {(
          [
            ['all', '전체'],
            ['expense', '지출'],
            ['income', '수입'],
            ['repayment', '대출상환'],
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

      <div className="card" style={{ padding: 12 }}>
        <div className="metric">
          <span>{list.length}건 · 지출 합계</span>
          <strong className="neg">− ₩ {formatKRWBare(total)}</strong>
        </div>
      </div>

      {byDay.length === 0 ? (
        <div className="empty">
          이 달의 내역이 없어요.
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
              <span className="tabular muted">
                −{formatKRWBare(items.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0))}
              </span>
            </div>
            <div className="list">
              {items.map((t) => (
                <TxRow key={t.id} t={t} onClick={() => setEditing(t)} />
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
