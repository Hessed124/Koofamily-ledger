// 더보기의 작은 화면들: 태그 모아보기, 엑셀 내보내기, 뱅크샐러드 분류 연결표
import { useMemo, useState } from 'react';
import { Download, Tag } from 'lucide-react';
import * as XLSX from 'xlsx';
import { deleteCategoryMap, fetchRange, saveCategoryMap, useLedger } from '../data';
import { EXPENSE_GROUPS } from '../../supabase/functions/_shared/categories.ts';
import { cardOf } from '../lib/cards';
import { Transaction } from '../types';
import { formatMan } from '../utils';
import { Modal } from './Modal';

// ---------- 태그 ----------

export function Tags({ onOpenTag }: { onOpenTag: (tag: string) => void }) {
  const { transactions, privateTx } = useLedger();
  const tags = useMemo(() => {
    const m = new Map<string, { spend: number; income: number; count: number; first: string; last: string; majors: Map<string, number> }>();
    for (const t of [...transactions, ...privateTx]) {
      for (const g of t.tags ?? []) {
        const v = m.get(g) ?? { spend: 0, income: 0, count: 0, first: t.occurred_at, last: t.occurred_at, majors: new Map() };
        v.count++;
        if (t.kind === 'expense') {
          v.spend += t.amount;
          v.majors.set(t.major, (v.majors.get(t.major) ?? 0) + t.amount);
        } else if (t.kind === 'refund') v.spend -= t.amount;
        else if (t.kind === 'income') v.income += t.amount;
        if (t.occurred_at < v.first) v.first = t.occurred_at;
        if (t.occurred_at > v.last) v.last = t.occurred_at;
        m.set(g, v);
      }
    }
    return [...m.entries()].sort((a, b) => b[1].last.localeCompare(a[1].last));
  }, [transactions, privateTx]);

  return (
    <div className="sub-screen">
      <h2 className="serif">태그 모아보기</h2>
      <p className="muted small">
        여러 카테고리에 흩어진 지출을 행사 단위로 묶어 봐요. 내역을 열어 태그를 붙이면 여기에 모여요. 예) #제주여행 #이사 #첫째돌잔치
      </p>
      {tags.length === 0 ? (
        <div className="empty">아직 태그가 없어요.</div>
      ) : (
        <div className="list" style={{ gap: 8 }}>
          {tags.map(([g, v]) => (
            <button key={g} className="loan-card" onClick={() => onOpenTag(g)}>
              <div className="loan-card-top">
                <div>
                  <div className="item-title">
                    <Tag size={14} /> #{g}
                  </div>
                  <div className="item-meta">
                    {v.first.slice(0, 10)}
                    {v.first.slice(0, 10) !== v.last.slice(0, 10) ? ` ~ ${v.last.slice(0, 10)}` : ''} · {v.count}건
                  </div>
                  <div className="item-meta">
                    {[...v.majors.entries()]
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 4)
                      .map(([m, a]) => `${m} ${formatMan(a)}`)
                      .join(' · ')}
                  </div>
                </div>
                <div className="loan-rate" style={{ fontSize: 17 }}>
                  {formatMan(v.spend)}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- 엑셀 내보내기 ----------

const KIND_KO: Record<string, string> = { expense: '지출', income: '수입', transfer: '이체', repayment: '대출상환', refund: '환불' };

export function ExportExcel() {
  const { household, members, cards, userId } = useLedger();
  const thisYear = new Date().getFullYear();
  const [range, setRange] = useState<'year' | 'last' | 'all' | 'custom'>('year');
  const [from, setFrom] = useState(`${thisYear}-01-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [includeMine, setIncludeMine] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async () => {
    if (!household) return;
    setBusy(true);
    setMsg(null);
    try {
      const [f, t] =
        range === 'year'
          ? [`${thisYear}-01-01`, `${thisYear + 1}-01-01`]
          : range === 'last'
            ? [`${thisYear - 1}-01-01`, `${thisYear}-01-01`]
            : range === 'all'
              ? ['2000-01-01', '2100-01-01']
              : [from, new Date(new Date(to).getTime() + 86400_000).toISOString().slice(0, 10)];
      const rows = (await fetchRange(household.id, new Date(`${f}T00:00:00`).toISOString(), new Date(`${t}T00:00:00`).toISOString())).filter(
        (x) => !x.private || (includeMine && x.owner_user_id === userId),
      );
      const name = (id: string | null) => members.find((m) => m.user_id === id)?.display_name ?? '공동';
      const toRow = (x: Transaction) => {
        const d = new Date(x.occurred_at);
        return {
          날짜: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
          시간: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
          종류: KIND_KO[x.kind] ?? x.kind,
          대분류: x.major,
          소분류: x.minor ?? '',
          내용: x.merchant,
          금액: x.kind === 'refund' ? -x.amount : x.amount,
          결제수단: x.method ?? '',
          카드: cardOf(x, cards)?.name ?? '',
          할부: (x.installment_months ?? 1) > 1 ? `${x.installment_months}개월${x.installment_interest ? '(유이자)' : ''}` : '',
          고정비: x.fixed ? 'O' : '',
          누구: name(x.owner_user_id),
          구분: x.business ? '사업' : x.private ? '용돈(숨김)' : '가정',
          태그: (x.tags ?? []).join(', '),
          메모: x.memo ?? '',
          원금: x.principal_part ?? '',
          이자: x.interest_part ?? '',
        };
      };
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.filter((x) => !x.business).map(toRow)), '가정 내역');
      const biz = rows.filter((x) => x.business);
      if (biz.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(biz.map(toRow)), '사업 내역');
      XLSX.writeFile(wb, `구씨네가계부_${f}_${t}.xlsx`);
      setMsg(`${rows.length}건을 내보냈어요.`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '내보내기 실패');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sub-screen">
      <h2 className="serif">엑셀로 내보내기</h2>
      <div className="form card">
        <div className="segmented">
          {(
            [
              ['year', `올해`],
              ['last', `작년`],
              ['all', '전체'],
              ['custom', '기간'],
            ] as const
          ).map(([v, l]) => (
            <button type="button" key={v} className={range === v ? 'active' : ''} onClick={() => setRange(v)}>
              {l}
            </button>
          ))}
        </div>
        {range === 'custom' && (
          <div className="form-row">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        )}
        <label className="checkbox-row">
          <input type="checkbox" checked={includeMine} onChange={(e) => setIncludeMine(e.target.checked)} />내 용돈(숨김) 내역도 포함
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          상대의 숨김 내역은 서버가 보내주지 않아서 포함되지 않아요. 사업 내역은 별도 시트로 나뉘어, 세금 신고 때 그대로 넘길 수 있어요.
        </p>
        <button className="btn primary block" onClick={run} disabled={busy}>
          <Download size={16} /> {busy ? '만드는 중…' : '엑셀 파일 받기'}
        </button>
        {msg && <p className="small">{msg}</p>}
      </div>
    </div>
  );
}

// ---------- 뱅크샐러드 분류 연결표 ----------

export function CategoryMaps() {
  const { household, transactions, privateTx, categoryMaps, reload } = useLedger();
  const [editing, setEditing] = useState<string | null>(null);

  const seen = useMemo(() => {
    const m = new Map<string, { count: number; unclassified: number; majors: Map<string, number> }>();
    for (const t of [...transactions, ...privateTx]) {
      if (!t.bs_category || t.kind !== 'expense') continue;
      const v = m.get(t.bs_category) ?? { count: 0, unclassified: 0, majors: new Map() };
      v.count++;
      if (t.major === '미분류') v.unclassified++;
      v.majors.set(t.major, (v.majors.get(t.major) ?? 0) + 1);
      m.set(t.bs_category, v);
    }
    for (const c of categoryMaps) if (!m.has(c.bs_category)) m.set(c.bs_category, { count: 0, unclassified: 0, majors: new Map() });
    return [...m.entries()].sort((a, b) => b[1].unclassified - a[1].unclassified || b[1].count - a[1].count);
  }, [transactions, privateTx, categoryMaps]);

  return (
    <div className="sub-screen">
      <h2 className="serif">뱅크샐러드 분류 연결</h2>
      <p className="muted small">
        뱅크샐러드 분류 이름을 앱 분류에 한 번 연결하면, 다음 엑셀 가져오기부터 자동으로 바뀌어요. 이미 들어온 내역 중 "미분류"인 것도 함께 바뀌어요. 가게별로 직접 고친 분류가 있으면 그게 먼저예요.
      </p>
      {seen.length === 0 ? (
        <div className="empty">뱅크샐러드 엑셀을 가져오면 여기에 분류 목록이 나와요.</div>
      ) : (
        <div className="list">
          {seen.map(([bs, v]) => {
            const map = categoryMaps.find((c) => c.bs_category === bs);
            const top = [...v.majors.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
            return (
              <div key={bs} className="list-item" onClick={() => setEditing(bs)} style={{ cursor: 'pointer' }}>
                <div className="item-main">
                  <div className="item-title">
                    {bs}
                    {v.unclassified > 0 && <span className="badge neg">미분류 {v.unclassified}</span>}
                  </div>
                  <div className="item-meta">
                    {v.count}건 · 지금 {map ? `연결: ${map.major}` : top ? `대부분 ${top}` : '-'}
                  </div>
                </div>
                <div className="item-amount">{map ? map.major : '연결'}</div>
              </div>
            );
          })}
        </div>
      )}
      {editing && household && (
        <Modal title={`"${editing}" 연결`} onClose={() => setEditing(null)}>
          <div className="form">
            <div className="quick-chips">
              {EXPENSE_GROUPS.filter((g) => g.major !== '미분류').map((g) => (
                <button
                  key={g.major}
                  type="button"
                  className={`quick-chip ${categoryMaps.find((c) => c.bs_category === editing)?.major === g.major ? 'active' : ''}`}
                  onClick={async () => {
                    await saveCategoryMap(household.id, editing, g.major, null);
                    await reload();
                    setEditing(null);
                  }}
                >
                  {g.major}
                </button>
              ))}
            </div>
            {categoryMaps.some((c) => c.bs_category === editing) && (
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await deleteCategoryMap(household.id, editing);
                  await reload();
                  setEditing(null);
                }}
              >
                연결 해제
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
