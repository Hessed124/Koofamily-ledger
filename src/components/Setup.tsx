import { FormEvent, useState } from 'react';
import { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';

/** 처음 로그인한 사람: 가족 만들기 / 배우자: 초대 코드로 참여 */
export function Setup({ session, onDone }: { session: Session; onDone: () => void }) {
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('');
  const [household, setHousehold] = useState('구씨네');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { error } =
        mode === 'create'
          ? await supabase.rpc('create_household', { p_name: household, p_display_name: name.trim() })
          : await supabase.rpc('join_household', { p_code: code, p_display_name: name.trim() });
      if (error) throw error;
      onDone();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '오류가 발생했어요');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login">
      <div className="login-inner">
        <div className="login-brand">
          <div className="login-brand-mark">₩</div>
          <span className="login-brand-name">Gu Family Ledger</span>
        </div>
        <h1 className="login-headline">
          함께 쓸 <em>가계부</em>를<br />
          연결해요.
        </h1>
        <p className="login-tagline">
          {session.user.email}
          <br />
          먼저 한 사람이 가족을 만들고, 다른 사람은 초대 코드로 들어와요.
        </p>

        <div className="segmented">
          <button className={mode === 'create' ? 'active' : ''} onClick={() => setMode('create')}>
            가족 만들기
          </button>
          <button className={mode === 'join' ? 'active' : ''} onClick={() => setMode('join')}>
            초대 코드로 참여
          </button>
        </div>

        <div className="login-card">
          <form onSubmit={submit} className="form">
            <label>
              내 이름 (가계부에 표시)
              <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="예: 남편, 보희" />
            </label>
            {mode === 'create' ? (
              <label>
                가계부 이름
                <input value={household} onChange={(e) => setHousehold(e.target.value)} />
              </label>
            ) : (
              <label>
                초대 코드 (설정 화면에 있어요)
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  required
                  maxLength={6}
                  placeholder="ABC123"
                  style={{ letterSpacing: 4, fontWeight: 700, textAlign: 'center' }}
                />
              </label>
            )}
            {error && <div className="error">{error}</div>}
            <button type="submit" className="btn primary block" disabled={loading}>
              {loading ? '연결 중…' : mode === 'create' ? '가족 만들기 →' : '참여하기 →'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
