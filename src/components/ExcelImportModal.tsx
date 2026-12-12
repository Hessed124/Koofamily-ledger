import { ChangeEvent, useState } from 'react';
import { supabase } from '../supabase';
import { useLedger } from '../data';
import { ImportRow, parseBanksaladFile } from '../lib/banksalad';
import { formatKRWBare } from '../utils';
import { Modal } from './Modal';

export function ExcelImportModal({ onClose }: { onClose: () => void }) {
  const { household, userId, transactions, reload } = useLedger();
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [skipDup, setSkipDup] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f || !household) return;
    setError(null);
    setBusy(true);
    try {
      const { data: rules } = await supabase.from('merchant_rules').select('merchant,major,minor,fixed').eq('household_id', household.id);
      const ruleMap = new Map((rules ?? []).map((r) => [r.merchant as string, r as { major: string; minor: string | null; fixed: boolean }]));
      setRows(await parseBanksaladFile(f, userId, transactions, ruleMap));
    } catch (err) {
      setError(err instanceof Error ? err.message : '파일을 읽지 못했어요');
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!rows || !household) return;
    const target = rows.filter((r) => !(skipDup && r.duplicate));
    setBusy(true);
    setError(null);
    try {
      const payload = target.map(({ duplicate: _d, ...r }) => ({
        ...r,
        household_id: household.id,
        owner_user_id: userId,
        scope: 'shared',
        source: 'banksalad',
      }));
      for (let i = 0; i < payload.length; i += 500) {
        const { error } = await supabase
          .from('transactions')
          .upsert(payload.slice(i, i + 500), { onConflict: 'household_id,dedupe_key', ignoreDuplicates: true });
        if (error) throw error;
      }
      setDone(payload.length);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '가져오기 실패');
    } finally {
      setBusy(false);
    }
  };

  const dup = rows?.filter((r) => r.duplicate).length ?? 0;
  const exp = rows?.filter((r) => r.kind === 'expense').reduce((a, r) => a + r.amount, 0) ?? 0;
  const range =
    rows && rows.length
      ? `${rows.map((r) => r.occurred_at).sort()[0].slice(0, 10)} ~ ${rows.map((r) => r.occurred_at).sort().slice(-1)[0].slice(0, 10)}`
      : '';

  return (
    <Modal title="뱅크샐러드 엑셀 가져오기" onClose={onClose}>
      {done !== null ? (
        <div className="form">
          <p>✅ {done}건을 가져왔어요.</p>
          <button className="btn primary block" onClick={onClose}>
            닫기
          </button>
        </div>
      ) : (
        <div className="form">
          <ol className="guide-steps">
            <li>뱅크샐러드 앱 → 메뉴 → 설정 → <b>엑셀 내보내기</b>(데이터 내보내기)에서 기간을 골라 메일로 받아요.</li>
            <li>받은 .xlsx 파일을 아래에서 선택해요. 비밀번호가 걸려 있으면 엑셀에서 풀고 다시 저장해 주세요.</li>
            <li>각자 자기 파일을 올리면 올린 사람 이름으로 기록돼요.</li>
          </ol>
          <label className="file-label">
            <input type="file" accept=".xlsx,.xls,.csv" onChange={onFile} disabled={busy} />
            {busy && !rows ? '읽는 중…' : '파일 선택'}
          </label>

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
                <span>지출 합계</span>
                <strong className="neg">₩ {formatKRWBare(exp)}</strong>
              </div>
              <div className="metric">
                <span>이미 있는 내역과 겹침</span>
                <strong>{dup}건</strong>
              </div>
              <label className="checkbox-row">
                <input type="checkbox" checked={skipDup} onChange={(e) => setSkipDup(e.target.checked)} />
                겹치는 {dup}건은 건너뛰기 (알림으로 이미 들어온 결제)
              </label>
            </div>
          )}

          {error && <div className="error">{error}</div>}
          {rows && (
            <button className="btn primary block" onClick={doImport} disabled={busy}>
              {busy ? '가져오는 중…' : `${rows.length - (skipDup ? dup : 0)}건 가져오기`}
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
