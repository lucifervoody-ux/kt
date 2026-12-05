// Чистые функции сборщика: разбор цен, проверка, сравнение с прошлым сбором.
// Здесь нет браузера, поэтому всё это легко проверить тестами (collector/lib.test.mjs).

export const MIN_PRICE = 300_000;
export const MAX_PRICE = 30_000_000;

// Статусы сайта, которые видит человек в приложении.
export const CHANGE = {
  same: 'Не изменилось',
  changed: 'Изменилось',
  check: 'Требует проверки',
  error: 'Ошибка доступа',
  first: 'Первая проверка',
  noScenario: 'Нет сценария',
};

// В каком порядке показывать сайты: сначала то, что требует внимания.
export const CHANGE_ORDER = [
  CHANGE.error, CHANGE.check, CHANGE.changed, CHANGE.first, CHANGE.same, CHANGE.noScenario,
];

// Достаёт из текста все суммы в рублях.
// Понимает «2 199 000 ₽», «2199000 руб.», «от 2,199 млн ₽», «до 300 тыс. ₽».
export function parseRubles(text) {
  if (!text) return [];
  let clean = String(text).replace(/\b\d{1,2}[./-]\d{1,2}[./-](?:19|20)\d{2}\b/g, ' ').replace(/[\u00a0\u202f\u2009]/g, ' ');
  const out = [];
  // Сначала «2,199 млн» и «300 тыс»: здесь запятая или точка — десятичная.
  clean = clean.replace(/(\d+(?:[.,]\d+)?)\s*(млн|тыс)/gi, (_, num, unit) => {
    const mult = unit.toLowerCase() === 'млн' ? 1_000_000 : 1_000;
    out.push(Math.round(Number(num.replace(',', '.')) * mult));
    return ' ';
  });
  // Потом обычные суммы: «2 199 000», «2199000», «2.199.000».
  for (const m of clean.matchAll(/\d{1,3}(?:[ .,]\d{3})+|\d+/g)) {
    const value = Number(m[0].replace(/[ .,]/g, ''));
    if (value >= 1000) out.push(value);
  }
  // Больше миллиарда — это склеенные числа, а не цена.
  return out.filter((v) => v >= 1000 && v < 1_000_000_000);
}

// Выгоды из текста. Берём только сумму сразу после слов «выгода», «скидка» или «преимущество»
// («Выгода по трейд-ин до 200 000 ₽», «с учетом прямой выгоды в 250 000 рублей»).
// Лизинг, ежемесячные платежи и маркетплейсы пропускаем, годы («2026 года») не считаем.
const BENEFIT_WORD = /(выгод|скидк|преимуществ)[а-яё]*/gi;
const NOT_BENEFIT = /лизинг|платеж|платёж|маркетплейс|в месяц/i;
// «Скидка на ТО / КАСКО / аксессуары» — скидка не на машину. Смотрим только сразу после слова «скидка».
const SERVICE = /^[\s:—–-]*(на|для)?\s*(ТО(?![А-ЯЁа-яё])|техобслуж|обслуживан|каско|страхов|аксессуар|шин|запчаст|сервис)/i;
// Выгода на машину меньше 10 000 ₽ не бывает: это скидка на что-то другое.
const MIN_BENEFIT = 10_000;

export function parseBenefits(text) {
  return parseBenefitsTyped(text).map((b) => b.value);
}

// Вид выгоды по словам рядом: «прямой выгоды», «выгоды по трейд-ин», «по лояльному трейд-ин».
// Без вида («Выгода до 500 000») — общая сумма.
const BENEFIT_KIND = [
  ['loyal', /лояльн/i], ['tradein', /трейд|trade|обмен|сдач/i], ['credit', /кредит|финанс|рассроч|лизинг/i],
  ['recycle', /утилиз/i], ['corporate', /корпоратив/i], ['direct', /прям|дилерск|специальн/i], ['extra', /дополнительн/i],
];
function benefitKind(context) {
  return (BENEFIT_KIND.find(([, re]) => re.test(context)) || ['general'])[0];
}

function parseBenefitsTyped(text) {
  // Переносы строк убираем: «Максимальная выгода\nдо 100 000 ₽» — это одна фраза.
  const clean = String(text || '').replace(/\b\d{1,2}[./-]\d{1,2}[./-](?:19|20)\d{2}\b/g, ' ').replace(/[\u00a0\u202f\u2009\n\r]/g, ' ');
  const out = [];
  for (const m of clean.matchAll(BENEFIT_WORD)) {
    // «по выгодной цене 1 890 000 ₽», «выгодное предложение» — это не сумма выгоды.
    if (/^выгодн/i.test(m[0]) && /^\s*(цен|предложен|услов)/i.test(clean.slice(m.index + m[0].length, m.index + m[0].length + 15))) continue;
    // Слова до «выгоды» смотрим только в той же фразе: «Платёж 25 000 ₽. Выгода…» — разные фразы.
    const before = clean.slice(Math.max(0, m.index - 25), m.index).split(/[.;!?]\s/).at(-1);
    let after = clean.slice(m.index + m[0].length, m.index + m[0].length + 70);
    after = after.split(/;|\.\s|(?=(выгод|скидк|преимуществ))/i)[0];
    // «с учетом выгоды от 4 099 000» — это цена, а не выгода.
    if (NOT_BENEFIT.test(before + m[0] + after) || SERVICE.test(after)) continue;
    // «от 50 000 до 300 000» — берём то, что после «до». Просто «от 4 099 000» — это цена, пропускаем.
    const upTo = after.match(/(?:^|[\s:—–-])до\s+(.*)/i);
    if (!upTo && /^[\s:—–-]*от\s/i.test(after)) continue;
    const nums = parseRubles((upTo ? upTo[1] : after).replace(/\b(19|20)\d{2}\s*(г\.|год|года|г\b)/gi, ' '));
    if (nums.length && nums[0] >= MIN_BENEFIT) {
      const head = (upTo ? after.slice(0, upTo.index) : after).split(/\d/)[0];
      out.push({ value: nums[0], kind: benefitKind(`${before.split(/\d/).at(-1)} ${m[0]} ${head}`) });
    }
  }
  return out;
}

// Итоговая выгода: разные виды выгоды из одной фразы складываем, одинаковые и общие — нет.
// «с учетом прямой выгоды в 250 000, выгоды по трейд-ин в 250 000 и лояльной выгоды 200 000» → 700 000.
// «Выгода 150 000 … выгода в размере 150 000» (одна выгода дважды) → 150 000.
// «Выгода до 500 000 | Трейд-ин до 300 000»: общая сумма уже включает части → 500 000.
// Разные фразы и сноски к разным комплектациям («Цена на … Премиум», «Цена на … Люкс») не складываем.
export function benefitTotal(text) {
  const pieces = String(text || '').replace(/[\u00a0\u202f\u2009]/g, ' ')
    .split(/(?<=[.!?;])\s+(?=[А-ЯЁA-Z«"(*¹²³])|(?<=[\s,])(?=[Цц]ен[аеуы]\s+(?:на|автомобил|модел))/);
  let best = null;
  for (const piece of pieces) {
    const found = parseBenefitsTyped(piece);
    if (!found.length) continue;
    const byKind = new Map();
    for (const { value, kind } of found) byKind.set(kind, Math.max(value, byKind.get(kind) || 0));
    const general = byKind.get('general') || 0;
    byKind.delete('general');
    const parts = [...byKind.values()].reduce((a, b) => a + b, 0);
    const total = /в том числе|включая|из них/i.test(piece) ? Math.max(...found.map((b) => b.value)) : Math.max(general, parts);
    if (best === null || total > best) best = total;
  }
  return best;
}

// Все суммы из текста как выгоды — для блоков, где сайт пишет сумму без слова «выгода»
// (в сценарии: benefit_all: true). Годы («2026 г.») не считаем.
export function parseAmounts(text) {
  return parseRubles(String(text || '').replace(/\b(19|20)\d{2}\s*(г\.|год|года|г\b)/gi, ' '));
}

// Чистит название модели: убирает марку в начале и хвост с ценой.
// «TENET T8 - от 2 899 000 ₽*» → «T8».
// В меню ESTEO те же автомобили EXLANTIX подписаны сокращённо.
function esteoModel(name, brand) {
  return /^esteo$/i.test(brand) && /^(?:ET8?|ES)$/i.test(name) ? 'EXLANTIX ' + name.toUpperCase() : name;
}

export function cleanModel(name, brand = '') {
  let m = String(name || '').replace(/[\u00a0\u202f]/g, ' ').replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰*]/g, '').replace(/\s+/g, ' ').trim();
  // «Ли Л6 | Li L6» — берём латинское название после черты.
  if (/\s[|I]\s/.test(m) || m.includes('|')) m = m.split(/\s*\|\s*|\sI\s/).map((x) => x.trim()).filter(Boolean).pop() || m;
  m = m.split(/\s*[-–—:]?\s*(?:от|до|цена)\s+\d/i)[0];
  m = m.split(/\s\d{1,3}(?:[ .,]\d{3})+/)[0];
  m = m.replace(/^автомобил[ьи]\s+/i, '').replace(/\s+в наличии$/i, '');
  if (brand && m.toLowerCase().startsWith(`${brand.toLowerCase()} `)) m = m.slice(brand.length + 1);
  // Карточки склада TANK содержат комплектацию и год, но сравниваем модели.
  if (/^tank$/i.test(brand)) m = m.replace(/^(300|400|500|700)\s+(?:(?:Сити\s+)?(?:Премиум|Драйв))(?:\s+20\d{2})?$/i, '$1');
  // Рекламный заголовок повторяет название модели, не создавая новую версию.
  if (/^jetour$/i.test(brand)) m = m.replace(/\s+[-–—]\s+лучший автомобиль$/i, '');
  if (/^(?:\+7(?:\D|$)|Подробнее о модели$|Обзор$|О модели$|Подробнее$|Честный trade-in$|Получи список наличия)/i.test(m)) return '';
  if (/^#rec|[{}<>]|расход топлива|дорожный просвет|кол\. мест|антикор|оформление|публичной офертой|компенсация проезда|авто с птс|госпрограмма|соцпрограмма|тест-драйв|открой другой|интеллектуальный$|^динамике$|приобретая|лизинг для|премиальные автомобили|^новинка$|^новая модель$|готов ко всему/i.test(m)) return '';
  m = m.replace(/\s+\d[.,]\d(?:hyb|t|\s+(?:AT|MT|CVT))(?=\s|$).*$/i, '').replace(/,\s*II(?:\s+Dragon)?$/i, '');
  return esteoModel(m.replace(/[\s*\-–—:]+$/, '').trim(), brand);
}

// Цены из текста. Если рядом есть «от 2 199 000», берём только такие суммы:
// так в цену не попадут выгоды и годы из сносок.
export function parsePrices(text) {
  // «от 14 770 ₽/мес» — это платёж в кредит, а не цена: убираем такие суммы.
  const clean = String(text || '').replace(/[\u00a0\u202f\u2009]/g, ' ')
    .replace(/(?:от\s*)?\d[\d .,]*\d\s*(?:₽|руб\.?|р\.)?\s*(?:\/|в)\s*мес(?:яц)?\.?/gi, ' ');
  const fromParts = [...clean.matchAll(/от\s*(\d[\d .,]*\d(?:\s*млн)?)/gi)].flatMap((m) => parseRubles(m[1]));
  return fromParts.length ? fromParts : parseRubles(clean);
}

// Название модели для сравнения: без регистра и лишних пробелов.
export function modelKey(name) {
  return String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function formatRub(value) {
  if (value === '-' || value === null || value === undefined) return '-';
  return `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;
}

export function formatPair(m) {
  return `${formatRub(m.price)}/${formatRub(m.max_benefit)}`;
}

// Склеивает строки с одной и той же моделью: цена минимальная, выгода максимальная.
export function mergeModels(rows) {
  const byKey = new Map();
  for (const r of rows) {
    const key = modelKey(r.model);
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...r, model: r.model.replace(/\s+/g, ' ').trim() });
      continue;
    }
    if (r.price !== '-' && (prev.price === '-' || r.price < prev.price)) {
      prev.price = r.price;
      if (r.source_url) prev.source_url = r.source_url;
    }
    if (r.max_benefit !== '-' && (prev.max_benefit === '-' || r.max_benefit > prev.max_benefit)) {
      prev.max_benefit = r.max_benefit;
    }
  }
  return [...byKey.values()];
}

// Ищет подозрительные цифры. Возвращает список причин (пустой, если всё в порядке).
export function validateModels(models) {
  const problems = [];
  for (const m of models) {
    if (m.price !== '-' && (m.price < MIN_PRICE || m.price > MAX_PRICE)) {
      problems.push(`${m.model}: странная цена ${formatRub(m.price)}`);
    }
    if (m.price !== '-' && m.max_benefit !== '-' && m.max_benefit > m.price) {
      problems.push(`${m.model}: выгода больше цены`);
    }
  }
  const byPrice = new Map();
  for (const model of models) {
    if (model.price !== '-') byPrice.set(model.price, (byPrice.get(model.price) || 0) + 1);
  }
  for (const [price, count] of byPrice) {
    if (count >= 3) problems.push(`Цена ${formatRub(price)} повторяется у ${count} моделей, нужна сверка с карточками`);
  }
  return problems;
}

// Сравнивает модели сайта с прошлым сбором. Возвращает список изменений текстом.
export function diffModels(prev, curr) {
  const changes = [];
  const prevMap = new Map(prev.map((m) => [modelKey(m.model), m]));
  const currMap = new Map(curr.map((m) => [modelKey(m.model), m]));
  for (const [key, m] of currMap) {
    const old = prevMap.get(key);
    if (!old) changes.push(`Новая модель: ${m.model} ${formatPair(m)}`);
    else if (old.price !== m.price || old.max_benefit !== m.max_benefit) {
      changes.push(`${m.model}: ${formatPair(old)} → ${formatPair(m)}`);
    }
  }
  for (const [key, m] of prevMap) {
    if (!currMap.has(key)) changes.push(`Модель пропала: ${m.model}`);
  }
  return changes;
}

// То же сравнение, но списком объектов: приложение рисует по нему стрелки и цвета.
export function diffDetails(prev, curr) {
  const out = [];
  const pick = (m) => ({ price: m.price, max_benefit: m.max_benefit });
  const prevMap = new Map(prev.map((m) => [modelKey(m.model), m]));
  const currMap = new Map(curr.map((m) => [modelKey(m.model), m]));
  for (const [key, m] of currMap) {
    const old = prevMap.get(key);
    if (!old) out.push({ type: 'new', model: m.model, now: pick(m) });
    else if (old.price !== m.price || old.max_benefit !== m.max_benefit) {
      out.push({ type: 'changed', model: m.model, was: pick(old), now: pick(m) });
    }
  }
  for (const [key, m] of prevMap) {
    if (!currMap.has(key)) out.push({ type: 'gone', model: m.model, was: pick(m) });
  }
  return out;
}

// Сравнение по тексту: для сайтов, где цены по моделям не разобрать (запасной шаблон, лендинги).
// Из видимого текста страницы берём строки про акции, выгоды и цены. Поменялись строки — предложение поменялось.
const PROMO_LINE = /выгод|скидк|акци|спецпредложен|преимуществ|подарок|бонус|рассрочк|кредит|трейд-?ин|\d[\d\s\u00a0]{3,}\s*(₽|руб)|\bот\s+\d|до\s+\d[\d\s\u00a0]*(₽|руб|%)/i;
// Строки с таймерами, датами и счётчиками меняются каждый день сами по себе, их не сравниваем.
const NOISE_LINE = /^(?:узнать о выгодах|выгодные условия|выгодный обмен автомобиля|срок кредита|выберите срок кредита|сумма кредита|трейд-ин|цена с учетом макс\. выгод)$|рассчита(?:йте|ть)\s+кредит|промывка\s+топливной\s+системы|осталось|до конца акции|\d{1,2}:\d{2}(:\d{2})?|\b\d+\s*(дн|час|мин|сек)\S*\s*\d*|©|cookie|куки|политик/i;
export const MAX_PROMO_LINES = 30;

export function extractPromoLines(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text || '').split(/\n+/)) {
    const line = raw.replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/\s+/g, ' ').trim();
    if (line.length < 8 || line.length > 300) continue;
    if (!PROMO_LINE.test(line) || NOISE_LINE.test(line)) continue;
    const short = line.slice(0, 140);
    if (seen.has(short.toLowerCase())) continue;
    seen.add(short.toLowerCase());
    out.push(short);
    if (out.length >= MAX_PROMO_LINES) break;
  }
  return out;
}

// Что добавилось и что пропало между двумя сборами текста.
export function diffLines(prev, curr) {
  const key = (l) => l.toLowerCase();
  const prevSet = new Set(prev.map(key));
  const currSet = new Set(curr.map(key));
  return [
    ...curr.filter((l) => !prevSet.has(key(l))).map((l) => `Добавилось: ${l}`),
    ...prev.filter((l) => !currSet.has(key(l))).map((l) => `Пропало: ${l}`),
  ];
}

// Решает, какой статус получит сайт, и что написать в «Что изменилось».
export function decideChange(site, prevSite) {
  if (site.status === 'no_scenario') return { change: CHANGE.noScenario, changes: [] };
  if (site.status === 'access_error') return { change: CHANGE.error, changes: [] };
  if (site.status === 'needs_check') return { change: CHANGE.check, changes: [] };
  if (!prevSite || prevSite.status !== 'ok' || !prevSite.models?.length) {
    return { change: CHANGE.first, changes: [`Записано моделей: ${site.models.length}`] };
  }
  const previous = /^esteo$/i.test(site.brand)
    ? mergeModels(prevSite.models.map(row => ({ ...row, model: esteoModel(row.model, site.brand) })))
    : prevSite.models;
  const changes = diffModels(previous, site.models);
  const diff = diffDetails(previous, site.models);
  // Прочерк хранит неизвестную сумму. Изменение условий подтверждают две числовые величины.
  const onlyMissingAmounts = diff.length > 0 && diff.every(item =>
    item.type === 'changed' && !['price', 'max_benefit'].some(field =>
      Number.isFinite(item.was[field]) && Number.isFinite(item.now[field]) && item.was[field] !== item.now[field]));
  if (onlyMissingAmounts) {
    const note = 'Одна из сумм отсутствует в текущем или предыдущем сборе. Изменение предложения требует проверки';
    return { change: CHANGE.check, changes, diff, comment: [site.comment, note].filter(Boolean).join('; ') };
  }
  return { change: changes.length ? CHANGE.changed : CHANGE.same, changes, diff };
}

export function sortSites(sites) {
  return [...sites].sort(
    (a, b) => CHANGE_ORDER.indexOf(a.change) - CHANGE_ORDER.indexOf(b.change) || a.id - b.id,
  );
}

export function summarize(sites) {
  const summary = Object.fromEntries(Object.values(CHANGE).map((c) => [c, 0]));
  for (const s of sites) summary[s.change] = (summary[s.change] || 0) + 1;
  return summary;
}

// Какие файлы истории удалить: старше keepDays от даты сбора, кроме самого свежего.
export function historyToDelete(dates, today, keepDays = 106) {
  const sorted = [...dates].sort();
  const newest = sorted[sorted.length - 1];
  const limit = new Date(today).getTime() - keepDays * 86_400_000;
  return sorted.filter((d) => d !== newest && new Date(d).getTime() < limit);
}

// Выгоды по моделям из сносок и баннеров страницы: «Выгода в размере 150 000 рублей указана для автомобилей
// «Geely Coolray»», «TANK (ТЭНК) 400 … с учетом прямой выгоды в 250 000 рублей», «CHERY TIGGO 9 / ВЫГОДА ПО ТРЕЙД-ИН ДО 600 000 ₽».
// Берём фразу (или баннер: название модели строкой выше), где упомянута ровно одна модель из списка,
// и самую большую выгоду в ней. Возвращает Map: название модели → выгода.
export function benefitsByModel(text, models) {
  const out = new Map();
  const names = [...new Set(models.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!names.length) return out;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Название модели как отдельное слово: «300» не должно найтись в «300 000», «X50» — в «X50+».
  // «НОВЫЙ COOLRAY» в сносках пишут просто «Geely Coolray»: ищем и без «новый».
  const bare = (n) => n.replace(/^(новый|новая|new)\s+/i, '');
  const patterns = names.map((n) => [n, new RegExp(`(^|[^0-9A-Za-zА-Яа-яЁё+])${esc(bare(n))}(?![0-9A-Za-zА-Яа-яЁё+]|\\s?\\d{3}\\b)`, 'i')]);
  const lines = String(text || '').replace(/[   ]/g, ' ').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const chunks = [];
  for (const [i, line] of lines.entries()) {
    for (const sentence of line.split(/(?<=[.!?;])\s+(?=[А-ЯЁA-Z«"(*¹²³])/)) chunks.push(sentence);
    // Баннер: «CHERY TIGGO 9» строкой выше, «ВЫГОДА ДО 600 000 ₽» ниже.
    if (i > 0 && line.length < 80 && lines[i - 1].length < 60) chunks.push(`${lines[i - 1]} ${line}`);
  }
  for (const chunk of chunks) {
    const best = benefitTotal(chunk);
    if (best === null) continue;
    let rest = chunk;
    const found = [];
    for (const [name, re] of patterns) {
      if (re.test(rest)) {
        found.push(name);
        rest = rest.replace(new RegExp(re.source, 'gi'), '$1 ');
      }
    }
    if (found.length !== 1) continue;
    if (best > (out.get(found[0]) || 0)) out.set(found[0], best);
  }
  return out;
}

export function assertUniqueIds(sites) {
  const seen = new Set();
  for (const {id} of sites) {
    if (seen.has(String(id))) throw new Error(`Повторяющийся ID в результате: ${id}`);
    seen.add(String(id));
  }
}
