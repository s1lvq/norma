/**
 * Kinds of Ukrainian normative acts (told apart by the portal's registration code and title)
 * and the acts each kind of business usually has to follow. Codes are data.rada.gov.ua
 * registration numbers ("nreg").
 */

export type ActKind = 'all' | 'laws' | 'codes' | 'cabinet' | 'president' | 'ministry' | 'nbu';

export const ACT_KINDS: Array<{ id: ActKind; label: string }> = [
  { id: 'all', label: 'Усі види' },
  { id: 'laws', label: 'Закони' },
  { id: 'codes', label: 'Кодекси' },
  { id: 'cabinet', label: 'Акти Кабміну' },
  { id: 'president', label: 'Укази Президента' },
  { id: 'ministry', label: 'Накази міністерств' },
  { id: 'nbu', label: 'Акти НБУ' },
];

/** Which kind an act is, from its registration code and title. */
export function actKindOf(radaId: string, title = '', kind = ''): Exclude<ActKind, 'all'> {
  const id = radaId.trim();
  if (/кодекс/i.test(title)) return 'codes';
  if (/нбу|національного банку/i.test(kind) || /^[nv]\d/i.test(id)) return 'nbu';
  if (/-(п|р)$/i.test(id)) return 'cabinet';
  if (/^\d+\/\d{4}(-рп)?$/.test(id)) return 'president';
  if (/^z\d/i.test(id)) return 'ministry';
  return 'laws';
}

export interface BusinessProfile {
  id: string;
  label: string;
  acts: Array<{ radaId: string; title: string }>;
}

const PERSONAL_DATA = { radaId: '2297-17', title: 'Про захист персональних даних' };
const LABOUR_CODE = { radaId: '322-08', title: 'Кодекс законів про працю' };
const TAX_CODE = { radaId: '2755-17', title: 'Податковий кодекс' };
const CIVIL_CODE = { radaId: '435-15', title: 'Цивільний кодекс' };
const REGISTRATION = { radaId: '755-15', title: 'Про державну реєстрацію юросіб і ФОП' };
const ACCOUNTING = { radaId: '996-14', title: 'Про бухгалтерський облік і фінзвітність' };
const LABOUR_SAFETY = { radaId: '2694-12', title: 'Про охорону праці' };
const CONSUMERS = { radaId: '1023-12', title: 'Про захист прав споживачів' };
const E_DOCS = { radaId: '851-15', title: 'Про електронні документи' };
const AML = { radaId: '361-20', title: 'Про запобігання відмиванню коштів' };

export const BUSINESS_PROFILES: BusinessProfile[] = [
  { id: 'fop', label: 'ФОП', acts: [TAX_CODE, REGISTRATION, CONSUMERS, LABOUR_CODE, PERSONAL_DATA] },
  {
    id: 'company',
    label: 'Компанія (ТОВ, АТ)',
    acts: [CIVIL_CODE, TAX_CODE, ACCOUNTING, LABOUR_CODE, LABOUR_SAFETY, PERSONAL_DATA, REGISTRATION],
  },
  {
    id: 'it',
    label: 'IT-компанія',
    acts: [
      { radaId: '1667-20', title: 'Про Дія Сіті' },
      PERSONAL_DATA,
      E_DOCS,
      { radaId: '2155-19', title: 'Про електронну ідентифікацію та довірчі послуги' },
      TAX_CODE,
      LABOUR_CODE,
    ],
  },
  {
    id: 'finance',
    label: 'Банк або фінкомпанія',
    acts: [
      { radaId: '2121-14', title: 'Про банки і банківську діяльність' },
      { radaId: '1591-20', title: 'Про платіжні послуги' },
      { radaId: '1953-20', title: 'Про фінансові послуги та фінкомпанії' },
      AML,
      { radaId: '2473-19', title: 'Про валюту і валютні операції' },
      PERSONAL_DATA,
    ],
  },
  {
    id: 'retail',
    label: 'Торгівля й послуги',
    acts: [CONSUMERS, CIVIL_CODE, TAX_CODE, LABOUR_CODE, PERSONAL_DATA, AML],
  },
  {
    id: 'health',
    label: 'Медицина й фармація',
    acts: [
      { radaId: '2801-12', title: 'Основи законодавства про охорону здоров’я' },
      { radaId: '123/96-вр', title: 'Про лікарські засоби' },
      { radaId: '222-19', title: 'Про ліцензування видів господарської діяльності' },
      PERSONAL_DATA,
      LABOUR_SAFETY,
    ],
  },
  {
    id: 'public',
    label: 'Державна установа',
    acts: [
      { radaId: '1700-18', title: 'Про запобігання корупції' },
      { radaId: '889-19', title: 'Про державну службу' },
      { radaId: '2939-17', title: 'Про доступ до публічної інформації' },
      { radaId: '922-19', title: 'Про публічні закупівлі' },
      PERSONAL_DATA,
    ],
  },
];
