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
import { BUSINESS_EXPENSE, BUSINESS_INCOME, TRANSFER_LABEL, categorize, categorizeIncome, setCategoryGroups } from '../_shared/categories.ts';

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

  // 가족 설정: 사업 계좌 키워드, 카드
  const [{ data: hh }, { data: cards }] = await Promise.all([
    admin.from('households').select('business_keywords').eq('id', hid).single(),
    admin.from('cards').select('id, owner_user_id, method_aliases, allowance_card').eq('household_id', hid).eq('active', true),
  ]);
  const business = ((hh?.business_keywords ?? []) as string[]).some((k) => k.trim() && raw.includes(k.trim()));
  const card = parsed.method
    ? ((cards ?? []) as { id: string; owner_user_id: string | null; method_aliases: string[]; allowance_card: boolean }[])
        .filter((c) => c.method_aliases.includes(parsed.method!) && (!c.owner_user_id || c.owner_user_id === uid))
        .sort((a, b) => Number(b.owner_user_id === uid) - Number(a.owner_user_id === uid))[0]
    : undefined;

  // 결제 취소: 같은 금액이면 원래 결제를 지우고, 일부 취소면 환불로 연결한다
  if (parsed.cancel) {
    const since = new Date(Date.now() - 60 * 86400_000).toISOString();
    const { data: recent } = await admin
      .from('transactions')
      .select('id, amount, merchant, major, minor, private, occurred_at')
      .eq('household_id', hid)
      .eq('owner_user_id', uid)
      .eq('kind', 'expense')
      .gte('occurred_at', since)
      .order('occurred_at', { ascending: false })
      .limit(200);
    const list = recent ?? [];
    const exact = list.find((r) => Number(r.amount) === parsed.amount && Date.now() - new Date(r.occurred_at).getTime() <= 7 * 86400_000);
    if (exact) {
      await admin.from('transactions').delete().eq('id', exact.id);
      return json({ ok: true, cancelled: exact.id });
    }
    const m = parsed.merchant.replace(/\s+/g, '');
    const partial = list.find(
      (r) => Number(r.amount) > parsed.amount && m && (r.merchant.replace(/\s+/g, '').includes(m) || m.includes(r.merchant.replace(/\s+/g, ''))),
    );
    const { error: refundErr } = await admin.from('transactions').insert({
      household_id: hid,
      owner_user_id: uid,
      occurred_at: parsed.occurredAt.toISOString(),
      kind: 'refund',
      amount: parsed.amount,
      major: partial?.major ?? '미분류',
      minor: partial?.minor ?? null,
      merchant: parsed.merchant || partial?.merchant || '',
      method: parsed.method ?? null,
      card_id: card?.id ?? null,
      private: partial?.private ?? !!card?.allowance_card,
      refund_of: partial?.id ?? null,
      scope: 'shared',
      source: 'notification',
      raw,
      dedupe_key: dedupeKey(uid, { ...parsed, kind: 'refund' }),
    });
    if (refundErr && refundErr.code !== '23505') return json({ error: refundErr.message }, 500);
    return json({ ok: true, refund: true, linked: partial?.id ?? null });
  }

  // 뱅크샐러드 알림과 카드사 알림이 같은 결제로 두 번 오는 경우: ±3분 안 같은 금액이면 건너뜀
  const t = parsed.occurredAt.getTime();
  const { data: near } = await admin
    .from('transactions')
    .select('id')
    .eq('household_id', hid)
    .eq('owner_user_id', uid)
    .eq('amount', parsed.amount)
    .gte('occurred_at', new Date(t - 3 * 60_000).toISOString())
    .lte('occurred_at', new Date(t + 3 * 60_000).toISOString())
    .limit(1);
  if (near?.[0]) return json({ ok: true, skipped: 'duplicate', id: near[0].id });

  // 가족이 고친 분류 목록 (지운 분류로는 넣지 않게)
  const { data: cats } = await admin.from('categories').select('kind, major, minor, fixed, regular').eq('household_id', hid);
  if (cats?.length) {
    const groups = (k: string) =>
      cats
        .filter((c) => c.kind === k && c.minor === '')
        .map((c) => ({
          major: c.major as string,
          color: '',
          fixed: !!c.fixed,
          regular: !!c.regular,
          items: cats.filter((x) => x.kind === k && x.major === c.major && x.minor !== '').map((x) => x.minor as string),
        }));
    setCategoryGroups(groups('expense'), groups('income'));
  }

  // 분류: 가족이 직접 고친 규칙(받는 사람 포함) → 자동 규칙
  const { data: rule } = await admin
    .from('merchant_rules')
    .select('major, minor, fixed, kind')
    .eq('household_id', hid)
    .eq('merchant', parsed.merchant)
    .maybeSingle();
  let kind: string = parsed.kind;
  if (rule?.kind && !parsed.transferType) kind = rule.kind;

  let major = '미분류';
  let minor: string | null = null;
  let fixed = false;
  if (business && (kind === 'expense' || kind === 'income')) {
    major = kind === 'expense' ? BUSINESS_EXPENSE : BUSINESS_INCOME;
  } else if (kind === 'expense') {
    const c = rule && (!rule.kind || rule.kind === 'expense') ? rule : categorize(parsed.merchant);
    major = c.major;
    minor = c.minor ?? null;
    fixed = !!c.fixed;
  } else if (kind === 'income') {
    major = rule?.kind === 'income' ? rule.major : categorizeIncome(raw);
    minor = rule?.kind === 'income' ? rule.minor ?? null : null;
  } else if (kind === 'repayment') {
    major = '대출상환';
    fixed = true;
  } else {
    major = parsed.transferType ? TRANSFER_LABEL[parsed.transferType] : '이체';
  }

  const { data: inserted, error } = await admin
    .from('transactions')
    .insert({
      household_id: hid,
      owner_user_id: uid,
      occurred_at: parsed.occurredAt.toISOString(),
      kind,
      amount: parsed.amount,
      major,
      minor,
      merchant: parsed.merchant,
      method: parsed.method ?? null,
      card_id: card?.id ?? null,
      private: kind === 'expense' && !business && !!card?.allowance_card,
      business,
      installment_months: kind === 'expense' && parsed.installmentMonths && parsed.installmentMonths > 1 ? parsed.installmentMonths : null,
      fixed,
      scope: 'shared',
      source: 'notification',
      raw,
      dedupe_key: dedupeKey(uid, { ...parsed, kind }),
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') return json({ ok: true, skipped: 'duplicate' });
    return json({ error: error.message }, 500);
  }
  return json({ ok: true, id: inserted.id, parsed: { ...parsed, major } });
});
