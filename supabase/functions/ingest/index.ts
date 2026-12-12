// 결제 알림 수신 함수.
// 두 사람의 갤럭시 폰에서 MacroDroid 가 알림이 뜰 때마다 이 주소로 POST 한다.
//
//   POST https://<project>.supabase.co/functions/v1/ingest
//   쿼리 파라미터 token=<설정 화면의 개인 토큰>, app=[app_name], title=[notification_title], text=[notification]
//   (JSON 본문 {"token": …, "app": …, "title": …, "text": …} 도 받는다)
//
// 배포: pnpm supabase functions deploy ingest --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2';
import { parseNotification, dedupeKey } from '../_shared/parse.ts';
import { categorize } from '../_shared/categories.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  // 값은 세 군데 어디서 와도 된다 (권장: 주소 뒤 쿼리 파라미터 — MacroDroid 가 알아서 인코딩해서
  // 알림 문구에 따옴표·줄바꿈이 있어도 깨지지 않는다)
  //   1) ?token=..&app=..&title=..&text=..   2) form 본문   3) JSON 본문
  const body: Record<string, string> = Object.fromEntries(new URL(req.url).searchParams);
  const reqText = await req.text();
  if (reqText.trim()) {
    try {
      Object.assign(
        body,
        reqText.trim().startsWith("{") ? JSON.parse(reqText) : Object.fromEntries(new URLSearchParams(reqText)),
      );
    } catch {
      // JSON 이 알림 문구 때문에 깨졌으면 쿼리 파라미터 값만으로 진행
      if (!body.token) return json({ error: 'invalid body' }, 400);
    }
  }

  const token = (body.token ?? '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(token)) return json({ error: 'invalid token' }, 401);

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  );

  const { data: member } = await admin
    .from('ingest_tokens')
    .select('user_id, household_id')
    .eq('token', token)
    .maybeSingle();
  if (!member) return json({ error: 'unknown token' }, 401);

  const title = body.title ?? '';
  const text = body.text ?? '';
  const raw = `${body.app ? `[${body.app}] ` : ''}${title}\n${text}`.trim();

  const parsed = parseNotification(title, text, new Date());
  if (!parsed) return json({ ok: true, skipped: 'not a payment' });

  const hid = member.household_id as string;
  const uid = member.user_id as string;

  // 결제 취소: 최근 7일 안의 같은 금액 지출을 찾아 지운다
  if (parsed.cancel) {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const { data: match } = await admin
      .from('transactions')
      .select('id')
      .eq('household_id', hid)
      .eq('owner_user_id', uid)
      .eq('kind', 'expense')
      .eq('amount', parsed.amount)
      .gte('occurred_at', since)
      .order('occurred_at', { ascending: false })
      .limit(1);
    if (match?.[0]) {
      await admin.from('transactions').delete().eq('id', match[0].id);
      return json({ ok: true, cancelled: match[0].id });
    }
    return json({ ok: true, skipped: 'cancel without match' });
  }

  // 뱅크샐러드 알림과 카드사 알림이 같은 결제로 두 번 오는 경우: ±3분 안 같은 금액이면 건너뜀
  const t = parsed.occurredAt.getTime();
  const { data: near } = await admin
    .from('transactions')
    .select('id')
    .eq('household_id', hid)
    .eq('owner_user_id', uid)
    .eq('amount', parsed.amount)
    .eq('kind', parsed.kind)
    .gte('occurred_at', new Date(t - 3 * 60_000).toISOString())
    .lte('occurred_at', new Date(t + 3 * 60_000).toISOString())
    .limit(1);
  if (near?.[0]) return json({ ok: true, skipped: 'duplicate', id: near[0].id });

  // 카테고리: 가족이 직접 고친 가맹점 규칙 → 키워드 규칙 순
  let major = '미분류';
  let minor: string | null = null;
  let fixed = false;
  if (parsed.kind === 'expense') {
    const { data: rule } = await admin
      .from('merchant_rules')
      .select('major, minor, fixed')
      .eq('household_id', hid)
      .eq('merchant', parsed.merchant)
      .maybeSingle();
    const c = rule ?? categorize(parsed.merchant);
    major = c.major;
    minor = c.minor ?? null;
    fixed = !!c.fixed;
  } else if (parsed.kind === 'income') {
    major = /급여|월급|상여/.test(raw) ? '급여' : '기타수입';
  } else {
    major = '이체';
  }

  const { data: inserted, error } = await admin
    .from('transactions')
    .insert({
      household_id: hid,
      owner_user_id: uid,
      occurred_at: parsed.occurredAt.toISOString(),
      kind: parsed.kind,
      amount: parsed.amount,
      major,
      minor,
      merchant: parsed.merchant,
      method: parsed.method ?? null,
      fixed,
      scope: 'shared',
      source: 'notification',
      raw,
      dedupe_key: dedupeKey(uid, parsed),
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') return json({ ok: true, skipped: 'duplicate' });
    return json({ error: error.message }, 500);
  }
  return json({ ok: true, id: inserted.id, parsed: { ...parsed, major } });
});
