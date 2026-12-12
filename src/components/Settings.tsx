import { useEffect, useState } from 'react';
import { Copy, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { INGEST_URL, supabase } from '../supabase';
import { saveBudget, useLedger } from '../data';
import { EXPENSE_GROUPS, colorOf } from '../../supabase/functions/_shared/categories.ts';
import { ExcelImportModal } from './ExcelImportModal';

function copy(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => alert('복사했어요'),
    () => prompt('복사해 주세요', text),
  );
}

export function Settings() {
  const { household, members, userId, budgets, reload } = useLedger();
  const [token, setToken] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [importing, setImporting] = useState(false);
  const me = members.find((m) => m.user_id === userId);
  const [name, setName] = useState(me?.display_name ?? '');

  useEffect(() => {
    supabase.rpc('my_ingest_token').then(({ data }) => setToken((data as string) ?? null));
  }, []);

  if (!household) return null;

  const rotate = async () => {
    if (!confirm('토큰을 새로 만들까요? MacroDroid 설정의 토큰도 바꿔야 해요.')) return;
    const { data } = await supabase.rpc('rotate_ingest_token');
    setToken(data as string);
  };

  const saveName = async () => {
    if (!name.trim()) return;
    await supabase.from('household_members').update({ display_name: name.trim() }).eq('user_id', userId);
    reload();
  };

  const myUrl = `${INGEST_URL}?token=${token ?? ''}`;

  return (
    <div className="screen">
      <div className="screen-header">
        <h1 className="serif">설정</h1>
      </div>

      <div className="card">
        <span className="eyebrow">가족</span>
        <h2 className="serif" style={{ margin: '4px 0 12px' }}>{household.name}</h2>
        {members.map((m) => (
          <div key={m.user_id} className="cut-row">
            <span className="legend-dot" style={{ background: m.color }} />
            <span className="cut-name">{m.display_name}</span>
            {m.user_id === userId && <span className="badge">나</span>}
          </div>
        ))}
        {members.length < 2 && (
          <div className="invite-box">
            <span className="muted small">배우자에게 이 초대 코드를 알려주세요. 로그인 후 "초대 코드로 참여"에 입력하면 돼요.</span>
            <button className="invite-code" onClick={() => copy(household.invite_code)}>
              {household.invite_code} <Copy size={14} />
            </button>
          </div>
        )}
        <div className="form" style={{ marginTop: 12 }}>
          <label>
            내 이름
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn" onClick={saveName}>저장</button>
            </div>
          </label>
        </div>
      </div>

      <div className="card">
        <span className="eyebrow">결제 알림 자동 기록 (MacroDroid)</span>
        <p className="muted small">
          갤럭시에서 뱅크샐러드·카드사 결제 알림이 뜨면 자동으로 이 가계부에 기록돼요. 두 사람 모두 각자 폰에서 한 번씩 설정해요.
        </p>
        <ol className="guide-steps">
          <li>Play 스토어에서 <b>MacroDroid</b> 설치 → 매크로 추가</li>
          <li>
            <b>트리거</b>: 기기 이벤트 → <b>알림</b> → 알림 수신 → 앱 선택: <b>뱅크샐러드</b>
            <br />
            <span className="muted small">카드사 앱도 같이 고르면 중복될 수 있어요. 뱅크샐러드 지출 알림이 켜져 있다면 뱅크샐러드 하나만 고르는 걸 추천해요. (같은 결제가 3분 안에 두 번 오면 하나만 기록돼요)</span>
          </li>
          <li>
            <b>동작</b>: 웹 상호작용 → <b>HTTP 요청</b> → 요청 방식 <b>POST</b>
            <div className="copy-field">
              <span>URL (내 전용 주소 · 토큰 포함)</span>
              <code>{!token ? '토큰을 불러오는 중…' : showToken ? myUrl : `${INGEST_URL}?token=••••••••`}</code>
              <button onClick={() => token && copy(myUrl)}><Copy size={14} /></button>
            </div>
            <div className="copy-field">
              <span>쿼리 파라미터 3개 (이름 → 값)</span>
              <code>
                app → [app_name]
                <br />
                title → [notification_title]
                <br />
                text → [notification]
              </code>
            </div>
            <span className="muted small">값의 [ ] 부분은 직접 치지 말고 값 칸 옆 <b>…</b>(매직 텍스트) 버튼으로 골라 넣어요.</span>
          </li>
          <li>매크로 저장 → MacroDroid에 <b>알림 접근 권한</b> 허용 → 배터리 최적화 <b>제외</b></li>
        </ol>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button className="btn" onClick={() => setShowToken((s) => !s)}>{showToken ? '토큰 숨기기' : '토큰 보기'}</button>
          <button className="btn" onClick={rotate}><RefreshCw size={14} /> 토큰 새로 만들기</button>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>토큰은 비밀번호처럼 다뤄 주세요. 다른 사람에게 알려지면 "새로 만들기"를 눌러요.</p>
      </div>

      <div className="card">
        <span className="eyebrow">뱅크샐러드 엑셀 (월말 보정)</span>
        <p className="muted small">알림으로 빠진 내역(계좌이체, 현금영수증 등)을 채워요. 겹치는 결제는 자동으로 건너뛰어요.</p>
        <button className="btn block" onClick={() => setImporting(true)}>
          <FileSpreadsheet size={16} /> 엑셀 가져오기
        </button>
      </div>

      <div className="card">
        <span className="eyebrow">월 예산</span>
        <p className="muted small">정해두면 피드백에서 초과·임박을 알려줘요. 0이면 예산 없음.</p>
        {EXPENSE_GROUPS.filter((g) => g.major !== '미분류').map((g) => {
          const b = budgets.find((x) => x.major === g.major);
          return (
            <div key={g.major} className="budget-input">
              <span className="legend-dot" style={{ background: colorOf(g.major) }} />
              <span className="cut-name">{g.major}</span>
              <input
                inputMode="numeric"
                defaultValue={b ? b.monthly_amount.toLocaleString('ko-KR') : ''}
                placeholder="0"
                onBlur={async (e) => {
                  const n = Number(e.target.value.replace(/[^0-9]/g, ''));
                  if (n === (b?.monthly_amount ?? 0)) return;
                  await saveBudget(household.id, g.major, n);
                  e.target.value = n ? n.toLocaleString('ko-KR') : '';
                  reload();
                }}
              />
              <span className="muted small">원</span>
            </div>
          );
        })}
      </div>

      {importing && <ExcelImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}
