import { ChangeEvent, FormEvent, useState } from 'react';
import { supabase } from '../supabase';
import { useLedger } from '../data';
import { ImportRow, MerchantRule, NeedPasswordError, bsMapKey, parseBanksaladFile } from '../lib/banksalad';
import { hasCategory, groupOf } from '../../supabase/functions/_shared/categories.ts';
import { formatKRWBare, formatMan, txMonth } from '../utils';
import { Modal } from './Modal';

type Rules = Map<string, MerchantRule>;

export function ExcelImportModal({ onClose }: { onClose: () => void }) {
  const { household, userId, members, transactions, privateTx, cards, categoryMaps, reload } = useLedger();
  const [file, setFile] = useState<File | null>(null);
  const [needPw, setNeedPw] = useState(false);
  const [password, setPassword] = useState('');
  const [owner, setOwner] = useState(userId);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [skipDup, setSkipDup] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  const loadRules = async (): Promise<Rules> => {
    const { data } = await supabase.from('merchant_rules').select('merchant,major,minor,fixed,kind').eq('household_id', household!.id);
    return new Map((data ?? []).map((r) => [r.merchant as string, r as MerchantRule]));
  };

  const parse = async (f: File, pw?: string, who = owner) => {
    if (!household) return;
    setError(null);
    setBusy(true);
    try {
      setRows(
        await parseBanksaladFile(
          f,
          {
            ownerId: who,
            myId: userId,
            existing: [...transactions, ...privateTx],
            rules: await loadRules(),
            categoryMaps: new Map(categoryMaps.map((c) => [bsMapKey(c.bs_category, c.bs_minor), { major: c.major, minor: c.minor }])),
            cards,
          },
          pw,
        ),
      );
      setNeedPw(false);
    } catch (err) {
      if (err instanceof NeedPasswordError) {
        setNeedPw(true);
      } else {
        setError(err instanceof Error ? err.message : '파일을 읽지 못했어요');
      }
    } finally {
      setBusy(false);
    }
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setRows(null);
    setPassword('');
    parse(f);
  };

  const onPassword = (e: FormEvent) => {
    e.preventDefault();
    if (file && password) parse(file, password);
  };

  const changeOwner = (id: string) => {
    setOwner(id);
    if (file && rows) parse(file, password || undefined, id);
  };

  const doImport = async () => {
    if (!rows || !household) return;
    const target = rows.filter((r) => !r.blocked && !r.replaceId && !(skipDup && r.duplicate));
    const replace = rows.filter((r) => !r.blocked && r.replaceId);
    setBusy(true);
    setError(null);
    try {
      // 뱅크샐러드에서 처음 보는 분류는 가족 분류에 추가
      const add = new Map<string, { kind: 'expense' | 'income'; major: string; minor: string }>();
      for (const r of [...target, ...replace]) {
        if (r.kind !== 'expense' && r.kind !== 'income') continue;
        const k = r.kind;
        if (!hasCategory(r.major, k)) add.set(`${k}|${r.major}|`, { kind: k, major: r.major, minor: '' });
        if (r.minor && !(hasCategory(r.major, k) && groupOf(r.major, k).items.includes(r.minor)))
          add.set(`${k}|${r.major}|${r.minor}`, { kind: k, major: r.major, minor: r.minor });
      }
      if (add.size) {
        const { error } = await supabase.from('categories').upsert(
          [...add.values()].map((c) => ({ ...c, household_id: household.id, sort: c.minor ? 601 : 600 })),
          { onConflict: 'household_id,kind,major,minor', ignoreDuplicates: true },
        );
        if (error) throw error;
      }
      // 반복 거래로 미리 들어간 자동이체는 엑셀 금액으로 맞춘다
      for (const r of replace) {
        const { error } = await supabase
          .from('transactions')
          .update({ amount: r.amount, occurred_at: r.occurred_at, method: r.method, bs_category: r.bs_category, bs_minor: r.bs_minor })
          .eq('id', r.replaceId!);
        if (error) throw error;
      }
      const payload = target.map(({ duplicate: _d, replaceId: _r, blocked: _b, ...r }) => ({
        ...r,
        household_id: household.id,
        owner_user_id: owner,
        scope: 'shared',
        source: 'banksalad',
      }));
      for (let i = 0; i < payload.length; i += 500) {
        const { error } = await supabase
          .from('transactions')
          .upsert(payload.slice(i, i + 500), { onConflict: 'household_id,dedupe_key', ignoreDuplicates: true });
        if (error) throw error;
      }
      setDone(payload.length + replace.length);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '가져오기 실패');
    } finally {
      setBusy(false);
    }
  };

  const dup = rows?.filter((r) => r.duplicate).length ?? 0;
  const sorted = rows ? rows.map((r) => r.occurred_at).sort() : [];
  const range = sorted.length ? `${sorted[0].slice(0, 10)} ~ ${sorted[sorted.length - 1].slice(0, 10)}` : '';
  const byMonth = new Map<string, { exp: number; inc: number; n: number }>();
  for (const r of rows ?? []) {
    const m = txMonth(r.occurred_at);
    const v = byMonth.get(m) ?? { exp: 0, inc: 0, n: 0 };
    v.n++;
    if (r.kind === 'expense') v.exp += r.amount;
    if (r.kind === 'income') v.inc += r.amount;
    byMonth.set(m, v);
  }
  const unclassified = rows?.filter((r) => r.kind === 'expense' && r.major === '미분류').length ?? 0;
  const blocked = rows?.filter((r) => r.blocked).length ?? 0;
  const replacing = rows?.filter((r) => r.replaceId && !r.blocked).length ?? 0;
  const moved = rows?.filter((r) => r.kind === 'transfer' && (r.major === '카드대금' || r.major === '선불충전')).length ?? 0;
  const repay = rows?.filter((r) => r.kind === 'repayment').length ?? 0;
  const ownerName = members.find((m) => m.user_id === owner)?.display_name ?? '';

  return (
    <Modal title="뱅크샐러드 내역 가져오기" onClose={onClose}>
      {done !== null ? (
        <div className="form">
          <p style={{ fontSize: 16 }}>✅ {done}건을 가져왔어요.</p>
          <p className="muted small" style={{ margin: 0 }}>
            홈·흐름·피드백에 바로 반영돼요. 미분류 내역은 내역 탭에서 카테고리를 정해 주면 다음부터 자동으로 분류돼요.
          </p>
          <button className="btn primary block" onClick={onClose}>
            닫기
          </button>
        </div>
      ) : (
        <div className="form">
          {!rows && (
            <ol className="guide-steps" style={{ margin: 0 }}>
              <li>
                뱅크샐러드 앱 → <b>전체</b>(오른쪽 아래) → 톱니바퀴 <b>설정</b> → <b>데이터 내보내기</b>(엑셀 내보내기)에서 기간을 고르고 메일로 받아요. <span className="muted">메뉴 이름은 앱 버전에 따라 조금 다를 수 있어요.</span>
              </li>
              <li>메일에 첨부된 엑셀(.xlsx)을 휴대폰에 <b>다운로드</b>해요.</li>
              <li>아래 <b>엑셀 파일 선택</b>으로 그 파일을 골라요. 비밀번호가 걸려 있으면 여기서 바로 풀 수 있어요.</li>
            </ol>
          )}

          {members.length > 1 && (
            <>
              <div className="field-label">누구의 뱅크샐러드 내역인가요?</div>
              <div className="segmented">
                {members.map((m) => (
                  <button type="button" key={m.user_id} className={owner === m.user_id ? 'active' : ''} onClick={() => changeOwner(m.user_id)}>
                    {m.display_name}
                  </button>
                ))}
              </div>
            </>
          )}

          <label className={`btn block file-label ${file ? '' : 'primary'}`}>
            {file ? `📄 ${file.name} · 다른 파일` : '엑셀 파일 선택 (.xlsx)'}
            <input
              type="file"
              accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              hidden
              onChange={onFile}
              disabled={busy}
            />
          </label>

          {needPw && (
            <form onSubmit={onPassword} className="form" style={{ gap: 8 }}>
              <label>
                파일 비밀번호
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                  placeholder="내보내기 메일에 안내된 비밀번호"
                  inputMode="text"
                  autoComplete="off"
                />
              </label>
              <p className="muted small" style={{ margin: 0 }}>
                비밀번호는 이 휴대폰 안에서만 쓰이고 어디에도 저장·전송되지 않아요.
              </p>
              <button type="submit" className="btn primary block" disabled={busy || !password}>
                {busy ? '푸는 중… (몇 초 걸려요)' : '열기'}
              </button>
            </form>
          )}

          {busy && !needPw && <p className="muted small">읽는 중…</p>}

          {rows && (
            <div className="card" style={{ margin: 0 }}>
              <div className="metric">
                <span>기간</span>
                <strong>{range}</strong>
              </div>
              <div className="metric">
                <span>전체</span>
                <strong>{rows.length}건</strong>
              </div>
              <div className="metric">
                <span>이미 있는 내역과 겹침</span>
                <strong>{dup}건</strong>
              </div>
              {moved > 0 && (
                <div className="metric">
                  <span>카드대금·선불충전 (이체로, 지출 제외)</span>
                  <strong>{moved}건</strong>
                </div>
              )}
              {repay > 0 && (
                <div className="metric">
                  <span>대출 상환 (지출 제외, 대출 탭에서 연결)</span>
                  <strong>{repay}건</strong>
                </div>
              )}
              {replacing > 0 && (
                <div className="metric">
                  <span>반복 거래 금액 맞춤</span>
                  <strong>{replacing}건</strong>
                </div>
              )}
              {blocked > 0 && (
                <p className="muted small" style={{ margin: '6px 0' }}>
                  {ownerName}님 용돈 카드 내역 {blocked}건은 숨김 거래라 {ownerName}님이 직접 가져와야 해요. 이번에는 빼고 가져와요.
                </p>
              )}
              {unclassified > 0 && (
                <div className="metric">
                  <span>카테고리 못 정한 지출</span>
                  <strong>{unclassified}건</strong>
                </div>
              )}
              <div className="import-months">
                {[...byMonth.entries()]
                  .sort((a, b) => b[0].localeCompare(a[0]))
                  .map(([m, v]) => (
                    <div key={m} className="cut-row">
                      <span className="cut-name">{m.replace('-', '년 ')}월</span>
                      <span className="muted small" style={{ margin: 0 }}>{v.n}건</span>
                      <span className="tabular pos">+{formatMan(v.inc)}</span>
                      <span className="tabular neg">−{formatMan(v.exp)}</span>
                    </div>
                  ))}
              </div>
              {dup > 0 && (
                <label className="checkbox-row">
                  <input type="checkbox" checked={skipDup} onChange={(e) => setSkipDup(e.target.checked)} />
                  겹치는 {dup}건은 건너뛰기 (알림으로 이미 들어온 결제)
                </label>
              )}
              <details className="raw-box" style={{ marginTop: 8 }}>
                <summary>미리보기 (최근 10건)</summary>
                {rows
                  .slice()
                  .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
                  .slice(0, 10)
                  .map((r, i) => (
                    <div key={i} className="cut-row" style={{ fontSize: 12.5 }}>
                      <span className="muted" style={{ width: 44 }}>{new Date(r.occurred_at).getMonth() + 1}/{new Date(r.occurred_at).getDate()}</span>
                      <span className="cut-name">{r.merchant || r.major}</span>
                      <span className="muted">{r.major}</span>
                      <span className={`tabular ${r.kind === 'income' ? 'pos' : ''}`}>{formatKRWBare(r.amount)}</span>
                    </div>
                  ))}
              </details>
            </div>
          )}

          {error && <div className="error">{error}</div>}
          {rows && (
            <button className="btn primary block" onClick={doImport} disabled={busy}>
              {busy ? '가져오는 중…' : `${rows.filter((r) => !r.blocked && !(skipDup && r.duplicate)).length}건 가져오기`}
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
