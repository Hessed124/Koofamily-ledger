// 앱(src)과 Edge Function(ingest)이 함께 쓰는 카테고리 정의.
// Deno 와 Vite 둘 다에서 돌아가야 하므로 외부 import 없이 순수 TS 로만 작성한다.

export interface CategoryGroup {
  major: string;
  color: string;
  /** 기본적으로 고정비로 볼지 */
  fixed?: boolean;
  /** 수입: 매달 들어오는 정기 수입인지 */
  regular?: boolean;
  items: string[];
}

export const EXPENSE_GROUPS: CategoryGroup[] = [
  { major: '식비', color: '#C45A3A', items: ['장보기', '외식', '배달', '간식'] },
  { major: '카페', color: '#B8964F', items: ['커피', '디저트'] },
  { major: '생활', color: '#8B9F6B', items: ['생필품', '다이소', '세탁', '미용'] },
  { major: '쇼핑', color: '#D9826A', items: ['온라인', '의류', '가전·가구'] },
  { major: '교통', color: '#5C7A6E', items: ['대중교통', '택시', '주유', '주차·통행료'] },
  { major: '주거·통신', color: '#6B5F52', fixed: true, items: ['월세·관리비', '공과금', '통신비', '인터넷'] },
  { major: '보험·금융', color: '#4A6A8A', fixed: true, items: ['보험료', '대출이자', '수수료'] },
  { major: '구독', color: '#8A6BA8', fixed: true, items: ['OTT', '음악', '멤버십', '앱'] },
  { major: '의료·건강', color: '#7AA095', items: ['병원', '약국', '운동'] },
  { major: '자녀·교육', color: '#C49445', items: ['학원', '교재', '육아용품'] },
  { major: '여가·여행', color: '#E07659', items: ['여행', '숙박', '문화·공연', '취미'] },
  { major: '경조사·선물', color: '#B23A3A', items: ['경조사', '선물', '부모님 용돈'] },
  { major: '용돈', color: '#7C8FA6', fixed: true, items: [] },
  { major: '미분류', color: '#9A8B7B', items: [] },
];

export const INCOME_GROUPS: CategoryGroup[] = [
  { major: '급여', color: '#5C7A6E', regular: true, items: ['남편 급여', '아내 급여'] },
  { major: '수당', color: '#7AA095', regular: true, items: ['부모급여', '아동수당', '기타 수당'] },
  { major: '사업소득', color: '#8FAE9F', regular: true, items: [] },
  { major: '성과급·상여', color: '#B8964F', items: ['성과급', '명절 상여', '인센티브'] },
  { major: '연말정산 환급', color: '#C49445', items: [] },
  { major: '부수입', color: '#D9826A', items: ['강의·원고료', '중고거래', '기타'] },
  { major: '기타수입', color: '#9A8B7B', items: ['이자·배당', '환급', '용돈', '기타'] },
];

/** 사업 거래는 가정 분류와 따로 둔다 */
export const BUSINESS_EXPENSE = '사업지출';
export const BUSINESS_INCOME = '매출';

/** 입금 문구 → 수입 분류 */
export function categorizeIncome(text: string): string {
  if (/상여|성과급|인센티브|보너스|PS\b|PI\b/i.test(text)) return '성과급·상여';
  if (/연말정산|근로소득.*환급/.test(text)) return '연말정산 환급';
  if (/아동수당|부모급여|양육수당|보육|육아수당|첫만남/.test(text)) return '수당';
  if (/급여|월급|salary/i.test(text)) return '급여';
  return '기타수입';
}

/** 지출처럼 보이지만 실제로는 돈이 옮겨가는 것 */
export function specialTransfer(text: string): 'card_bill' | 'prepaid' | null {
  if (/승인/.test(text) && !/출금|충전/.test(text)) return null;
  if (/카드\s*(결제)?\s*대금|카드\s*값|결제\s*대금|카드\s*청구/.test(text)) return 'card_bill';
  if (
    /쿠페이|쿠팡\s*페이\s*머니|쿠팡\s*\(\s*쿠페이/.test(text) ||
    /(네이버\s*페이|카카오\s*페이|토스\s*페이|페이코|쿠팡).{0,12}(머니)?\s*충전|충전.{0,12}(쿠팡|네이버\s*페이|카카오\s*페이|토스\s*페이|페이코)/.test(text)
  )
    return 'prepaid';
  return null;
}

export const TRANSFER_LABEL = { card_bill: '카드대금', prepaid: '선불충전' } as const;

/** 대출 원리금 출금 */
export function looksLikeLoanPayment(text: string): boolean {
  return /대출|원리금/.test(text) && /출금|자동이체|납부|상환|이체/.test(text) && !/승인|입금/.test(text);
}

export function groupOf(major: string, kind: 'expense' | 'income' = 'expense'): CategoryGroup {
  const list = kind === 'income' ? INCOME_GROUPS : EXPENSE_GROUPS;
  return list.find((g) => g.major === major) ?? (kind === 'income' ? INCOME_GROUPS[INCOME_GROUPS.length - 1] : EXPENSE_GROUPS[EXPENSE_GROUPS.length - 1]);
}

export function colorOf(major: string, kind: 'expense' | 'income' = 'expense'): string {
  return groupOf(major, kind).color;
}

// 가맹점 이름 키워드 → 카테고리. 위에서부터 처음 맞는 규칙을 쓴다.
const RULES: { re: RegExp; major: string; minor?: string; fixed?: boolean }[] = [
  { re: /넷플릭스|netflix|디즈니|disney|티빙|tving|웨이브|wavve|쿠팡플레이|왓챠/i, major: '구독', minor: 'OTT', fixed: true },
  { re: /유튜브|youtube|멜론|지니뮤직|스포티파이|spotify|애플뮤직|플로/i, major: '구독', minor: '음악', fixed: true },
  { re: /쿠팡\s*와우|네이버\s*플러스|배민클럽|요기패스|스마일클럽/i, major: '구독', minor: '멤버십', fixed: true },
  { re: /apple\.com|google\s*play|구글플레이|앱스토어|chatgpt|openai|claude|anthropic/i, major: '구독', minor: '앱', fixed: true },
  { re: /스타벅스|투썸|이디야|메가커피|메가mgc|컴포즈|빽다방|폴바셋|할리스|커피빈|블루보틀|카페|coffee/i, major: '카페', minor: '커피' },
  { re: /배달의민족|배민|요기요|쿠팡이츠/i, major: '식비', minor: '배달' },
  { re: /이마트|홈플러스|롯데마트|코스트코|트레이더스|하나로마트|마트|노브랜드|컬리|오아시스|정육|농협/i, major: '식비', minor: '장보기' },
  { re: /gs25|cu\b|씨유|세븐일레븐|7-eleven|이마트24|편의점|파리바게뜨|뚜레쥬르|베이커리|던킨|배스킨/i, major: '식비', minor: '간식' },
  { re: /식당|김밥|치킨|피자|버거|맥도날드|롯데리아|맘스터치|서브웨이|국밥|고기|횟집|분식|반점|초밥|스시|레스토랑|bbq|교촌|bhc/i, major: '식비', minor: '외식' },
  { re: /다이소/i, major: '생활', minor: '다이소' },
  { re: /올리브영|헤어|미용|네일/i, major: '생활', minor: '미용' },
  { re: /세탁|크린토피아/i, major: '생활', minor: '세탁' },
  { re: /쿠팡|11번가|g마켓|지마켓|옥션|네이버페이|스마트스토어|ssg|무신사|29cm|에이블리|지그재그|알리|테무|temu/i, major: '쇼핑', minor: '온라인' },
  { re: /유니클로|자라|zara|h&m|탑텐|스파오|아울렛|백화점/i, major: '쇼핑', minor: '의류' },
  { re: /이케아|ikea|하이마트|전자랜드|삼성전자|lg전자|한샘/i, major: '쇼핑', minor: '가전·가구' },
  { re: /카카오\s*t|카카오택시|택시|우티|타다/i, major: '교통', minor: '택시' },
  { re: /주유|sk에너지|gs칼텍스|s-oil|에쓰오일|현대오일뱅크|알뜰주유/i, major: '교통', minor: '주유' },
  { re: /하이패스|주차|톨게이트|도로공사/i, major: '교통', minor: '주차·통행료' },
  { re: /교통|지하철|버스|코레일|ktx|srt|티머니|캐시비/i, major: '교통', minor: '대중교통' },
  { re: /관리비|월세|임대료/i, major: '주거·통신', minor: '월세·관리비', fixed: true },
  { re: /한국전력|한전|가스|수도|도시가스/i, major: '주거·통신', minor: '공과금', fixed: true },
  { re: /skt|sk텔레콤|kt\b|lg유플러스|lgu\+|알뜰폰|통신/i, major: '주거·통신', minor: '통신비', fixed: true },
  { re: /보험|생명|화재|손해/i, major: '보험·금융', minor: '보험료', fixed: true },
  { re: /대출|이자/i, major: '보험·금융', minor: '대출이자', fixed: true },
  { re: /병원|의원|치과|한의원|클리닉/i, major: '의료·건강', minor: '병원' },
  { re: /약국/i, major: '의료·건강', minor: '약국' },
  { re: /헬스|필라테스|요가|피트니스|수영/i, major: '의료·건강', minor: '운동' },
  { re: /학원|교육|학습지|교재|서점|교보문고|yes24|알라딘/i, major: '자녀·교육', minor: '학원' },
  { re: /키즈|유아|아기|베이비|토이저러스/i, major: '자녀·교육', minor: '육아용품' },
  { re: /호텔|모텔|펜션|리조트|야놀자|여기어때|에어비앤비|airbnb|아고다|agoda|booking/i, major: '여가·여행', minor: '숙박' },
  { re: /항공|대한항공|아시아나|제주항공|진에어|티웨이|여행/i, major: '여가·여행', minor: '여행' },
  { re: /cgv|메가박스|롯데시네마|영화|공연|인터파크|티켓|yes24티켓/i, major: '여가·여행', minor: '문화·공연' },
  { re: /꽃|플라워|축의|조의|부의/i, major: '경조사·선물', minor: '경조사' },
];

export interface Categorized {
  major: string;
  minor?: string;
  fixed: boolean;
}

export function categorize(merchant: string): Categorized {
  const m = merchant.trim();
  for (const r of RULES) {
    if (r.re.test(m)) {
      const g = groupOf(r.major);
      return { major: r.major, minor: r.minor, fixed: r.fixed ?? !!g.fixed };
    }
  }
  return { major: '미분류', fixed: false };
}

/** 뱅크샐러드 카테고리 이름 → 우리 대분류 */
export function mapBanksaladCategory(major: string, minor?: string): string | null {
  const s = `${major} ${minor ?? ''}`;
  const table: [RegExp, string][] = [
    [/카페|커피|디저트/, '카페'],
    [/식비|식사|외식|배달|장보기|마트|편의점|간식/, '식비'],
    [/생활|생필품|미용|뷰티/, '생활'],
    [/쇼핑|온라인|의류|패션|가전|가구/, '쇼핑'],
    [/교통|자동차|주유|택시|대중교통/, '교통'],
    [/주거|통신|관리비|공과금|월세/, '주거·통신'],
    [/보험|금융|수수료/, '보험·금융'],
    [/구독|멤버십|OTT|정기/, '구독'],
    [/의료|건강|병원|약국|운동|헬스/, '의료·건강'],
    [/교육|학습|자녀|육아/, '자녀·교육'],
    [/여행|숙박|문화|여가|취미|영화|공연/, '여가·여행'],
    [/경조사|선물|회비|부모님/, '경조사·선물'],
    [/용돈/, '용돈'],
  ];
  for (const [re, ours] of table) if (re.test(s)) return ours;
  return null;
}
