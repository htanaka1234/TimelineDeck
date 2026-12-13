// Empty lists are unrestricted. Keep the current list independent of future defaults.
export interface TimelineFilter {
  regions: string[]
  languages: string[]
  showRegion: boolean
}
export const allPosts: TimelineFilter = { regions: [], languages: [], showRegion: false }

const countries =
  `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP
KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW`.split(
    /\s+/,
  )
const languages =
  `aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy
ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv
mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw
ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu ckb yue`.split(/\s+/)

// These are public labels in their own right. A broad region does not
// identify a particular country within it.
const broad: Record<string, [string, string]> = {
  eap: ['東アジア・太平洋', 'East Asia and Pacific'],
  eca: ['ヨーロッパ・中央アジア', 'Europe and Central Asia'],
  lac: ['中南米・カリブ海', 'Latin America and Caribbean'],
  mena: ['中東・北アフリカ', 'Middle East and North Africa'],
  na: ['北米', 'North America'],
  sa: ['南アジア', 'South Asia'],
  ssa: ['サハラ以南のアフリカ', 'Sub-Saharan Africa'],
  eu: ['ヨーロッパ', 'Europe'],
  asia: ['アジア', 'Asia'],
  africa: ['アフリカ', 'Africa'],
  oceania: ['オセアニア', 'Oceania'],
  sam: ['南米', 'South America'],
}
const codes = { regions: [...countries, ...Object.keys(broad), 'unknown'], languages: [...languages, 'unknown'] }
export type FilterField = keyof typeof codes
export function validFilter(v: TimelineFilter) {
  const valid = (field: FilterField) =>
    Array.isArray(v[field]) &&
    new Set(v[field]).size === v[field].length &&
    v[field].every((code) => codes[field].includes(code))
  return !!v && typeof v.showRegion === 'boolean' && valid('regions') && valid('languages')
}

const labels = new Map<string, Map<string, string>>()
export function filterNames(field: FilterField, en: boolean) {
  const key = field + en
  if (!labels.has(key)) {
    const formatter = new Intl.DisplayNames(en ? 'en' : 'ja', {
      type: field === 'regions' ? 'region' : 'language',
    })
    const entries = new Map<string, string>()
    for (const code of codes[field]) {
      const area = field === 'regions' && broad[code]
      const label = code === 'unknown' ? (en ? 'Unknown' : '不明') : area ? area[en ? 1 : 0] : formatter.of(code)
      entries.set(code, label ?? code)
    }
    labels.set(key, entries)
  }
  return labels.get(key)!
}

const normalize = (name: string) => name.toLowerCase().replace(/\band\b|\bthe\b|[\s&・、,.-]/g, '')
let lookup: Map<string, string> | undefined
export function regionCode(text: string) {
  if (!lookup) {
    lookup = new Map()
    for (const en of [true, false])
      for (const [code, label] of filterNames('regions', en)) lookup.set(normalize(label), code)
    for (const [name, code] of Object.entries({
      'United States of America': 'US',
      USA: 'US',
      UK: 'GB',
      米国: 'US',
      アメリカ合衆国: 'US',
      英国: 'GB',
      'Korea, Republic of': 'KR',
      Russia: 'RU',
      Turkey: 'TR',
      'East Asia & Pacific': 'eap',
      東アジアおよび太平洋: 'eap',
    }))
      lookup.set(normalize(name), code)
  }
  return countries.includes(text.trim()) ? text.trim() : (lookup.get(normalize(text)) ?? 'unknown')
}
export function postLanguage(tag?: string | null) {
  const code = tag?.toLowerCase().split(/[-_]/)[0] || ''
  const canonical = code === 'fil' ? 'tl' : code === 'iw' ? 'he' : code === 'in' ? 'id' : code
  return languages.includes(canonical) ? canonical : 'unknown'
}
export function matchesFilter(filter: TimelineFilter, language: string, region: string) {
  return (
    (!filter.languages.length || filter.languages.includes(language)) &&
    (!filter.regions.length || filter.regions.includes(region))
  )
}
