// Раскладка результатов по листам Google-таблицы (кнопка 3): какие значения в какие колонки.
// Оформление, списки и цвета таблицы настраивает человек, программа их не трогает:
// она находит свои колонки по заголовкам и пишет только значения, выбирая их из списков колонки.
// Здесь нет обращения к Google, поэтому это легко проверить тестами. Запись в таблицу — в export.mjs.

import { assertUniqueIds, CHANGE } from './lib.mjs';
import { HEALTH, KONGET } from './checks.mjs';

// Колонка: заголовок, под которым программа ищет её в таблице.
const col = (title) => ({ title });

// Что выгружаем: имя листа → { columns, rows }.
export function openingResult(health, reason = '') {
  if (!health) return ['', ''];
  if (health === HEALTH.manual) return ['Проверить вручную', `Ручная проверка. ${reason || 'Не удалось подтвердить открытие сайта'}`];
  const opened = [HEALTH.ok, HEALTH.slow].includes(health);
  return [opened ? 'Работает' : 'Не работает', reason || (opened ? 'Страница открылась' : health === HEALTH.stub ? 'Вместо сайта показана заглушка' : 'Главная страница не открылась')];
}

// ID может быть переназначен другой посадочной странице того же домена.
export function siteAddress(value) {
  const address = String(value ?? '').trim();
  try {
    const url = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`);
    return url.host.toLowerCase().replace(/^www\./, '') + url.pathname.replace(/\/+$/, '') + url.search + url.hash;
  } catch { return address; }
}

export function validateExport({ health, konget, utp, registry }) {
  const active = registry.filter(site => site.active);
  if (!active.length) throw new Error('В реестре нет активных сайтов. Выгрузка остановлена');
  for (const [name, report, field, statuses, expected] of [
    ['Работа сайтов', health, 'health', HEALTH, active],
    ['Скрипт Конгет', konget, 'konget', KONGET, active],
    ['УТП', utp, 'change', CHANGE, active.filter(s => s.utp)],
  ]) {
    if (!Array.isArray(report?.sites) || report.partial || report.stopped || !Number.isFinite(Date.parse(report.checked_at))) {
      throw new Error(`${name}: нужен завершённый отчёт. Запустите проверку повторно`);
    }
    assertUniqueIds(report.sites);
    const byId = new Map(report.sites.map(row => [String(row.id), row]));
    const missing = expected.filter(site => {
      const row = byId.get(String(site.id));
      return !row || siteAddress(site.site) !== siteAddress(row.site) || !Object.values(statuses).includes(row[field]);
    });
    if (missing.length) throw new Error(`${name}: нет результата по адресам из реестра (ID: ${missing.map(s => s.id).join(', ')})`);
  }
  if (health.checked_at !== konget.checked_at) throw new Error('Сайты и скрипт проверены в разных прогонах. Повторите объединённую проверку');
  const elapsed = Date.parse(utp.checked_at) - Date.parse(health.checked_at);
  if (active.some(site => site.utp) && (elapsed < 0 || elapsed > 24 * 3600_000)) {
    throw new Error('Для выгрузки нужна проверка сайтов за 24 часа до сбора УТП. Повторите проверки');
  }
}

export function buildSheets({ health, konget, utp, registry }) {
  for (const report of [health, konget, utp]) assertUniqueIds(report?.sites || []);
  const current = registry ? new Map(registry.filter((s) => s.active).map((s) => [String(s.id), s])) : null;
  const matches = (a, b) => a && b && siteAddress(a.site) === siteAddress(b.site);
  const byId = (report, include = () => true) => new Map((report?.sites || [])
    .filter((s) => !current || (matches(s, current.get(String(s.id))) && include(current.get(String(s.id)))))
    .map((s) => [String(s.id), s]));
  const h = byId(health);
  const k = byId(konget);
  const u = byId(utp, (s) => s.utp);
  const ids = [...new Set([...(current?.keys() || []), ...h.keys(), ...k.keys(), ...u.keys()])].sort((a, b) => Number(a) - Number(b));

  // «Сводка»: одна строка на сайт, все три проверки рядом. Проблемные сайты сверху.
  const summary = ids.map((id) => {
    const site = current?.get(id) || h.get(id) || k.get(id) || u.get(id);
    const hs = h.get(id);
    const ks = matches(site, k.get(id)) ? k.get(id) : null;
    const us = matches(site, u.get(id)) ? u.get(id) : null;
    const problems = [hs?.health && hs.health !== HEALTH.ok, ks?.konget && ks.konget !== KONGET.ok,
      us?.change && [CHANGE.error, CHANGE.check].includes(us.change)].filter(Boolean).length;
    return {
      problems,
      row: [
        Number(id), site.company || '', site.site, site.brand || '', site.responsible || '',
        openingResult(hs?.health, hs?.reason)[0], ks?.konget || '', us?.change || '',
        us?.change === CHANGE.changed ? (us.changes || []).join('; ') : '',
        // Если сайт не открылся, причина у проверки работы и у скрипта одна: пишем её один раз.
        [...new Set([hs?.reason, ks?.konget === KONGET.down && hs?.reason ? '' : ks?.reason, us?.comment].filter(Boolean))].join('; '),
      ],
    };
  }).sort((a, b) => b.problems - a.problems || a.row[0] - b.row[0]).map((x) => x.row);

  return {
    'Сводка': {
      columns: [
        col('ID'), col('Компания'), col('Сайт'), col('Бренд'), col('Ответственный'),
        col('Сайт работает'), col('Скрипт Конгет'), col('УТП'), col('Что изменилось'), col('Комментарий'),
      ],
      rows: summary,
    },
    'Сайты и скрипт': {
      columns: [
        col('ID'), col('Сайт'), col('Статус'), col('Код ответа'), col('Причина'), col('Скрипт Конгет'),
        col('Было'), col('Как стоит'), col('Пояснение скрипта'), col('Скрипт раньше'),
      ],
      rows: [...new Set([...h.keys(), ...k.keys()])].map((id) => {
        const hs = h.get(id);
        const script = k.get(id);
        const ks = !hs || matches(hs, script) ? script : null;
        const [status, detail] = openingResult(hs?.health, hs?.reason);
        return [Number(id), (hs || ks).site, status, hs?.code ?? '', detail, ks?.konget || '',
          (hs?.was || '').replace('Было: ', ''), ks?.kind || '',
          ks?.reason && ks.reason !== hs?.reason ? ks.reason : '', (ks?.was || '').replace('Было: ', '')];
      }),
    },
    // «УТП»: одна строка — один сайт. Есть ли изменения с прошлого сбора и какие.
    'УТП': {
      columns: [
        col('ID'), col('Сайт'), col('Бренд'), col('Статус'), col('Изменения'), col('Что изменилось'),
        col('Комментарий'),
      ],
      rows: [...u.values()].map((s) => [
        s.id, s.site, s.brand || '', s.change,
        s.change === CHANGE.changed ? 'Да' : s.change === CHANGE.same ? 'Нет' : '',
        s.change === CHANGE.changed ? (s.changes || []).join('; ') : '', s.comment || '',
      ]),
    },
  };
}

// Значения листа: строка 1 — заголовки колонок, дальше данные.
export function sheetValues({ columns, rows }) {
  return [columns.map((c) => c.title), ...rows];
}

// Если в выпадающем списке колонки нет нашего статуса, пишем ближайший из тех, что есть.
export const FALLBACK = {
  [KONGET.wrong]: KONGET.manual,
  [KONGET.noToken]: KONGET.manual,
};

const norm = (v) => String(v ?? '').trim().toLowerCase();

// Данные в листах начинаются не выше 3-й строки (B3): выше человек держит шапку и оформление.
export const FIRST_DATA_ROW = 3;
const HEADER_SEARCH_ROWS = 6;

// Строка заголовков — та из первых строк листа, где больше всего наших заголовков (нужно хотя бы два).
// rows — массив строк листа сверху (индексы с нуля). Возвращает индекс строки или -1.
export function findHeaderRow(rows, titles) {
  const want = new Set(titles.map(norm));
  let best = -1;
  let bestCount = 1;
  rows.slice(0, HEADER_SEARCH_ROWS).forEach((r, i) => {
    const n = (r || []).filter((c) => want.has(norm(c))).length;
    if (n > bestCount) {
      best = i;
      bestCount = n;
    }
  });
  return best;
}

// Раскладывает колонки листа по заголовкам, которые стоят в таблице (строка 1).
// Сначала точное совпадение, потом по началу: «Статус» найдёт «Статус на 2026-10-29».
// lists — значения выпадающих списков по номеру колонки таблицы: значение не из списка
// заменяем по FALLBACK. Возвращает колонки { index, title, values }, ненайденные заголовки
// и значения, которых нет в списке.
export function placeColumns({ columns, rows }, headers, lists = []) {
  const taken = new Set();
  const found = new Array(columns.length).fill(-1);
  const match = (test) => columns.forEach((c, i) => {
    if (found[i] >= 0) return;
    const at = headers.findIndex((h, j) => !taken.has(j) && norm(h) && test(norm(h), norm(c.title)));
    if (at >= 0) {
      found[i] = at;
      taken.add(at);
    }
  });
  match((h, t) => h === t);
  match((h, t) => h.startsWith(`${t} `) || t.startsWith(`${h} `));

  const unknown = new Set();
  const placed = [];
  columns.forEach((c, i) => {
    const index = found[i];
    if (index < 0) return;
    const list = lists[index];
    const values = rows.map((r) => {
      const v = r[i];
      if (!list?.length || v === '' || v == null || list.includes(v)) return v;
      if (list.includes(FALLBACK[v])) return FALLBACK[v];
      unknown.add(`${headers[index]}: ${v}`);
      return v;
    });
    placed.push({ index, title: headers[index], values });
  });
  return { placed, missing: columns.filter((_, i) => found[i] < 0).map((c) => c.title), unknown: [...unknown] };
}

// Лист «Сайты» — список сайтов, по которому работают все проверки. Его заполняет человек, программа только читает.
export const SITES_SHEET = 'Сайты';

// Лист «Сайты» целиком (строка 1 — заголовки) → список сайтов для проверок.
// Колонки ищем по заголовкам, поэтому их можно переставлять и удалять ненужные.
// Пустые строки и строки без ID или адреса пропускаем; «Проверять: Нет» — сайт временно не проверяем.
export function parseSites(grid, { strict = false } = {}) {
  const found = findHeaderRow(grid, ['ID', 'Сайт', 'Бренд', 'Компания', 'Проверять']);
  const at0 = found < 0 ? 0 : found;
  const header = grid[at0] || [];
  const rows = grid.slice(at0 + 1);
  const at = (title) => header.findIndex((h) => norm(h) === norm(title));
  const idx = {
    id: at('ID'), company: at('Компания'), site: at('Сайт'), brand: at('Бренд'), responsible: at('Ответственный'),
    active: at('Проверять'), token: at('Токен Конгет'), verified: at('Проверено вручную'), utp: at('Проверять УТП'),
  };
  const get = (r, i) => {
    const v = i < 0 ? '' : String(r[i] ?? '').trim();
    return v === 'None' ? '' : v;
  };
  if (strict && (idx.id < 0 || idx.site < 0)) throw new Error('В реестре нужны заголовки ID и Сайт');
  const out = [];
  const seen = new Map();
  for (const [index, r] of rows.entries()) {
    const id = Number(get(r, idx.id));
    const site = get(r, idx.site).replace(/\/+$/, '');
    const row = at0 + index + 2;
    if (strict && r.some(value => String(value ?? '').trim()) && (!Number.isSafeInteger(id) || id < 1 || !site)) {
      throw new Error(`Лист «${SITES_SHEET}»: в строке ${row} нужны положительный целый ID и адрес`);
    }
    if (!id || !site) continue;
    if (seen.has(id)) throw new Error(`Лист «${SITES_SHEET}»: повторяющийся ID ${id} в строках ${seen.get(id)} и ${row}. Исправьте ID в таблице`);
    seen.set(id, row);
    out.push({
      id,
      company: get(r, idx.company),
      site,
      brand: get(r, idx.brand),
      responsible: get(r, idx.responsible),
      active: get(r, idx.active).toLowerCase() !== 'нет',
      konget_token: get(r, idx.token),
      verified: get(r, idx.verified).toLowerCase() === 'да',
      // «Проверять УТП: Нет» — сайт остаётся в проверке работы и Конгета, но УТП не сверяем.
      utp: get(r, idx.utp).toLowerCase() !== 'нет',
    });
  }
  return out;
}
