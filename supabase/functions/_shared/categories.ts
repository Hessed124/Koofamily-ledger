// 앱(src)과 Edge Function(ingest)이 함께 쓰는 카테고리 정의.
// Deno 와 Vite 둘 다에서 돌아가야 하므로 외부 import 없이 순수 TS 로만 작성한다.

export interface CategoryGroup {
  major: string;
  color: string;
  /** 기본적으로 고정비로 볼지 */
  fixed?: boolean;
  /** 수입: 매달 들어오는 정기 수입인지 */
  regular?: boolean;
  /** 앱 기능이 쓰는 분류 (이름 변경·삭제 불가) */
  system?: boolean;
  items: string[];
}

// 기본 분류 — 뱅크샐러드 분류를 따른다. 앱에서는 가족별 분류(categories 테이블)로 바뀐다 (setCategoryGroups).
export const EXPENSE_GROUPS: CategoryGroup[] = [
  { major: '식비', color: '#C45A3A', items: ['외식', '배달', '식재료(오프라인)', '식재료(온라인)', '간식'] },
  { major: '카페/간식', color: '#B8964F', items: ['커피/음료', '베이커리', '디저트', '편의점'] },
  { major: '술/유흥', color: '#8E4A5A', items: ['술집', '유흥'] },
  { major: '생활', color: '#8B9F6B', items: ['생필품', '다이소', '세탁'] },
  { major: '쇼핑', color: '#D9826A', items: ['온라인쇼핑', '의류', '가구/가전/홈데코', '잡화'] },
  { major: '미용', color: '#D48BA0', items: ['미용실', '화장품', '네일'] },
  { major: '교통', color: '#5C7A6E', items: ['대중교통', '택시'] },
  { major: '자동차', color: '#3F5F73', items: ['주유', '주차', '통행료', '정비/수리'] },
  { major: '주거/통신', color: '#6B5F52', fixed: true, items: ['관리비', '월세', '휴대폰', '인터넷/TV', '전기세', '가스비', '수도세'] },
  { major: '금융', color: '#4A6A8A', fixed: true, items: ['보험', '이자/대출', '수수료'] },
  { major: '의료/건강', color: '#7AA095', items: ['병원비', '약국', '운동'] },
  { major: '자녀/육아', color: '#C49445', items: ['교육비', '육아용품', '어린이집/유치원'] },
  { major: '교육/학습', color: '#A9873C', items: ['학원/강의', '도서'] },
  { major: '문화/여가', color: '#E07659', items: ['구독', '영화/공연', '취미', '놀이/체험'] },
  { major: '여행/숙박', color: '#C76B4F', items: ['숙박', '항공', '여행'] },
  { major: '반려동물', color: '#9C7B5B', items: ['사료/용품', '동물병원'] },
  { major: '경조/선물', color: '#B23A3A', items: ['경조사', '선물', '부모님 용돈'] },
  { major: '기부/헌금', color: '#7D6B8F', items: ['기부/후원', '헌금'] },
  { major: '용돈', color: '#7C8FA6', fixed: true, system: true, items: [] },
  { major: '미분류', color: '#9A8B7B', system: true, items: [] },
];

export const INCOME_GROUPS: CategoryGroup[] = [
  { major: '급여', color: '#5C7A6E', regular: true, items: ['남편 급여', '아내 급여'] },
  { major: '수당', color: '#7AA095', regular: true, items: ['부모급여', '아동수당', '기타 수당'] },
  { major: '사업소득', color: '#8FAE9F', regular: true, system: true, items: [] },
  { major: '성과급·상여', color: '#B8964F', items: ['성과급', '명절 상여', '인센티브'] },
  { major: '연말정산 환급', color: '#C49445', items: [] },
  { major: '부수입', color: '#D9826A', items: ['강의·원고료', '중고거래', '기타'] },
  { major: '금융수입', color: '#4A6A8A', items: ['이자', '배당', '캐시백'] },
  { major: '용돈', color: '#7C8FA6', items: [] },
  { major: '기타수입', color: '#9A8B7B', system: true, items: ['환급', '기타'] },
];

/** 색을 따로 안 고른 분류에 돌려가며 붙이는 색 */
export const EXTRA_COLORS = ['#6F8FAF', '#A0785A', '#7E9C5B', '#B06A8F', '#5F8F8A', '#C08A3E', '#8A7DB8', '#A65F4E'];

/** 가족별 분류로 바꾼다. 배열을 그대로 두고 내용만 바꿔서 import 한 곳 모두 새 목록을 본다 */
export function setCategoryGroups(expense: CategoryGroup[], income: CategoryGroup[]) {
  if (expense.length) EXPENSE_GROUPS.splice(0, EXPENSE_GROUPS.length, ...expense);
  if (income.length) INCOME_GROUPS.splice(0, INCOME_GROUPS.length, ...income);
}

/** 이 분류가 목록에 있는지 */
export function hasCategory(major: string, kind: 'expense' | 'income' = 'expense'): boolean {
  return (kind === 'income' ? INCOME_GROUPS : EXPENSE_GROUPS).some((g) => g.major === major);
}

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

const FALLBACK = { expense: { major: '미분류', color: '#9A8B7B', items: [] }, income: { major: '기타수입', color: '#9A8B7B', items: [] } };

export function groupOf(major: string, kind: 'expense' | 'income' = 'expense'): CategoryGroup {
  const list = kind === 'income' ? INCOME_GROUPS : EXPENSE_GROUPS;
  const fb = kind === 'income' ? '기타수입' : '미분류';
  return list.find((g) => g.major === major) ?? list.find((g) => g.major === fb) ?? FALLBACK[kind];
}

export function colorOf(major: string, kind: 'expense' | 'income' = 'expense'): string {
  return groupOf(major, kind).color;
}

// 가맹점 이름 키워드 → 카테고리. 위에서부터 처음 맞는 규칙을 쓴다.
const CONVENIENCE = /gs25|\bcu\b|씨유|세븐일레븐|7-eleven|이마트24|emart24|미니스톱|편의점/i;

const RULES: { re: RegExp; major: string; minor?: string; fixed?: boolean; strong?: boolean }[] = [
  { re: /넷플릭스|netflix|디즈니|disney|티빙|tving|웨이브|wavve|쿠팡플레이|왓챠/i, major: '문화/여가', minor: '구독', fixed: true },
  { re: /유튜브|youtube|멜론|지니뮤직|스포티파이|spotify|애플뮤직|플로/i, major: '문화/여가', minor: '구독', fixed: true },
  { re: /쿠팡\s*와우|네이버\s*플러스|배민클럽|요기패스|스마일클럽/i, major: '문화/여가', minor: '구독', fixed: true },
  { re: /apple\.com|google\s*play|구글플레이|앱스토어|chatgpt|openai|claude|anthropic/i, major: '문화/여가', minor: '구독', fixed: true },
  { re: /스타벅스|투썸|이디야|메가커피|메가mgc|컴포즈|빽다방|폴바셋|할리스|커피빈|블루보틀|카페|coffee/i, major: '카페/간식', minor: '커피/음료' },
  { re: /배달의민족|배민|요기요|쿠팡이츠/i, major: '식비', minor: '배달' },
  { re: /이마트|홈플러스|롯데마트|코스트코|트레이더스|하나로마트|마트|노브랜드|컬리|오아시스|정육|농협/i, major: '식비', minor: '식재료(오프라인)' },
  { re: /파리바게뜨|뚜레쥬르|베이커리|던킨|성심당/i, major: '카페/간식', minor: '베이커리' },
  { re: /배스킨|설빙|디저트/i, major: '카페/간식', minor: '디저트' },
  // 편의점은 뱅크샐러드 분류보다 이 규칙이 먼저 (strong)
  { re: CONVENIENCE, major: '카페/간식', minor: '편의점', strong: true },
  { re: /식당|김밥|치킨|피자|버거|맥도날드|롯데리아|맘스터치|서브웨이|국밥|고기|횟집|분식|반점|초밥|스시|레스토랑|bbq|교촌|bhc/i, major: '식비', minor: '외식' },
  { re: /다이소/i, major: '생활', minor: '다이소' },
  { re: /헤어|미용/i, major: '미용', minor: '미용실' },
  { re: /네일/i, major: '미용', minor: '네일' },
  { re: /올리브영|아리따움|이니스프리/i, major: '미용', minor: '화장품' },
  { re: /세탁|크린토피아/i, major: '생활', minor: '세탁' },
  { re: /쿠팡|11번가|g마켓|지마켓|옥션|네이버페이|스마트스토어|ssg|무신사|29cm|에이블리|지그재그|알리|테무|temu/i, major: '쇼핑', minor: '온라인쇼핑' },
  { re: /유니클로|자라|zara|h&m|탑텐|스파오|아울렛|백화점/i, major: '쇼핑', minor: '의류' },
  { re: /이케아|ikea|하이마트|전자랜드|삼성전자|lg전자|한샘/i, major: '쇼핑', minor: '가구/가전/홈데코' },
  { re: /카카오\s*t|카카오택시|택시|우티|타다/i, major: '교통', minor: '택시' },
  { re: /주유|sk에너지|gs칼텍스|s-oil|에쓰오일|현대오일뱅크|알뜰주유/i, major: '자동차', minor: '주유' },
  { re: /주차/i, major: '자동차', minor: '주차' },
  { re: /하이패스|톨게이트|도로공사/i, major: '자동차', minor: '통행료' },
  { re: /교통|지하철|버스|코레일|ktx|srt|티머니|캐시비/i, major: '교통', minor: '대중교통' },
  { re: /관리비|월세|임대료/i, major: '주거/통신', minor: '관리비', fixed: true },
  { re: /도시가스|가스/i, major: '주거/통신', minor: '가스비', fixed: true },
  { re: /수도/i, major: '주거/통신', minor: '수도세', fixed: true },
  { re: /한국전력|한전/i, major: '주거/통신', minor: '전기세', fixed: true },
  { re: /skt|sk텔레콤|kt\b|lg유플러스|lgu\+|알뜰폰|통신/i, major: '주거/통신', minor: '휴대폰', fixed: true },
  { re: /보험|생명|화재|손해/i, major: '금융', minor: '보험', fixed: true },
  { re: /대출|이자/i, major: '금융', minor: '이자/대출', fixed: true },
  { re: /병원|의원|치과|한의원|클리닉/i, major: '의료/건강', minor: '병원비' },
  { re: /약국/i, major: '의료/건강', minor: '약국' },
  { re: /헬스|필라테스|요가|피트니스|수영/i, major: '의료/건강', minor: '운동' },
  { re: /학원|교육|학습지|교재|서점|교보문고|yes24|알라딘/i, major: '교육/학습', minor: '학원/강의' },
  { re: /어린이집|유치원/i, major: '자녀/육아', minor: '어린이집/유치원' },
  { re: /동물병원/i, major: '반려동물', minor: '동물병원' },
  { re: /펫|애견|사료/i, major: '반려동물', minor: '사료/용품' },
  { re: /헌금|교회|성당/i, major: '기부/헌금', minor: '헌금' },
  { re: /술집|호프|포차|이자카야|와인바/i, major: '술/유흥', minor: '술집' },
  { re: /키즈|유아|아기|베이비|토이저러스/i, major: '자녀/육아', minor: '육아용품' },
  { re: /호텔|모텔|펜션|리조트|야놀자|여기어때|에어비앤비|airbnb|아고다|agoda|booking/i, major: '여행/숙박', minor: '숙박' },
  { re: /항공|대한항공|아시아나|제주항공|진에어|티웨이|여행/i, major: '여행/숙박', minor: '여행' },
  { re: /cgv|메가박스|롯데시네마|영화|공연|인터파크|티켓|yes24티켓/i, major: '문화/여가', minor: '영화/공연' },
  { re: /꽃|플라워|축의|조의|부의/i, major: '경조/선물', minor: '경조사' },
];

export interface Categorized {
  major: string;
  minor?: string;
  fixed: boolean;
  /** 뱅크샐러드 분류보다 먼저 쓸 규칙인지 */
  strong?: boolean;
}

export function categorize(merchant: string): Categorized {
  const m = merchant.trim();
  for (const r of RULES) {
    if (r.re.test(m)) {
      if (!hasCategory(r.major)) {
        // 가족이 이 대분류를 다른 대분류의 소분류로 옮겼으면 거기로 (예: 식비 › 카페/간식)
        const host = EXPENSE_GROUPS.find((g) => g.items.includes(r.major));
        if (!host) continue;
        return { major: host.major, minor: r.major, fixed: r.fixed ?? !!host.fixed, strong: r.strong };
      }
      const g = groupOf(r.major);
      const minor = r.minor && g.items.includes(r.minor) ? r.minor : undefined;
      return { major: r.major, minor, fixed: r.fixed ?? !!g.fixed, strong: r.strong };
    }
  }
  return { major: '미분류', fixed: false };
}
