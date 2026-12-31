const DEFAULT_PROFILE = {
  name: 'Вячеслав · NEEX',
  role: 'Сайты, Telegram-боты и ИИ-автоматизация',
  demo: 'https://1337neex.github.io/neex-motors/',
  note: 'Могу быстро собрать первый экран или рабочий прототип, чтобы вы сразу увидели результат вживую.',
  niches: ['site', 'bot', 'ai', 'design', 'dev'],
  alerts: true,
  awaiting: null, // 'name' | 'demo' | 'note' | null
};

const DEFAULT_AUTO_STATE = {
  active: false,
  chatId: '1900212334',
  startedAt: 0,
  untilTs: 0,
  hours: 0,
  dailyLimit: 20,
  sentToday: 0,
  sentTodayDate: '',
  sessionSent: 0,
  sessionSkipped: 0,
  lastHeartbeat: 0,
  lastStatus: 'Остановлен',
  recent: [],
};

const NICHE_BUTTONS = {
  '🌐 Сайты': 'site',
  '🤖 Боты / TMA': 'bot',
  '⚡️ ИИ / Парсеры': 'ai',
  '🎨 Веб-дизайн': 'design',
  '🔥 Все свежие': 'all',
};

const NICHE_COMMANDS = {
  '/fresh': 'all',
  '/sites': 'site',
  '/bots': 'bot',
  '/ai': 'ai',
  '/design': 'design',
};

const NICHE_NAMES = {
  all: 'Все свежие',
  site: 'Сайты',
  bot: 'Боты / TMA',
  ai: 'ИИ / Парсеры',
  design: 'Веб-дизайн',
  dev: 'Разработка',
};

const MAIN_KEYBOARD = {
  keyboard: [
    [{ text: '🌐 Сайты' }, { text: '🤖 Боты / TMA' }],
    [{ text: '⚡️ ИИ / Парсеры' }, { text: '🎨 Веб-дизайн' }],
    [{ text: '🔥 Все свежие' }, { text: '🚀 Автоотклик' }],
    [{ text: '👤 Профиль' }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: 'Выбери нишу, автоотклик или команду /…',
};

function todayBarnaul() {
  // UTC+7
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtAge(iso) {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 60) return `${mins} мин`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ч`;
  const days = Math.floor(hrs / 24);
  return `${days} дн`;
}

function fmtRemaining(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h} ч ${m} мин`;
  return `${m} мин`;
}

function fmtTimeBna(ts) {
  if (!ts) return '—';
  const d = new Date(ts + 7 * 3600 * 1000);
  return d.toISOString().slice(11, 16);
}

async function tg(token, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function loadProfile(env, chatId) {
  const raw = await env.RADAR_KV.get(`profile:${chatId}`, 'json');
  if (!raw) return { ...DEFAULT_PROFILE, niches: [...DEFAULT_PROFILE.niches] };
  return {
    ...DEFAULT_PROFILE,
    ...raw,
    niches: Array.isArray(raw.niches) ? raw.niches : [...DEFAULT_PROFILE.niches],
  };
}

async function saveProfile(env, chatId, profile) {
  await env.RADAR_KV.put(`profile:${chatId}`, JSON.stringify(profile));
}

async function loadAutoState(env) {
  const [raw, hb] = await Promise.all([
    env.RADAR_KV.get('auto:state', 'json'),
    env.RADAR_KV.get('auto:hb', 'json'),
  ]);
  const st = {
    ...DEFAULT_AUTO_STATE,
    ...(raw || {}),
    recent: Array.isArray(raw?.recent) ? raw.recent : [],
  };
  if (hb && hb.ts && hb.ts > (st.lastHeartbeat || 0)) {
    st.lastHeartbeat = hb.ts;
  }
  const today = todayBarnaul();
  if (st.sentTodayDate !== today) {
    st.sentToday = 0;
    st.sentTodayDate = today;
  }
  return st;
}

async function saveAutoState(env, state) {
  await env.RADAR_KV.put('auto:state', JSON.stringify(state));
}

async function loadOrders(env, fresh = false) {
  const url = env.ORDERS_URL + (fresh ? `?t=${Date.now()}` : '');
  const r = await fetch(url, {
    cf: fresh ? { cacheTtl: 0 } : { cacheTtl: 45, cacheEverything: true },
  });
  if (!r.ok) throw new Error(`orders.json HTTP ${r.status}`);
  return r.json();
}

const CLOSED_RE = /(?:(?:ваканси[яи]|заказ|проект|задач[аи]|позици[яи]|поиск|набор|заявк[аи]|тендер|подбор)\s*[:—–-]?\s*(?:уже\s+)?(?:закрыт[аоы]?|заверш[её]н[аоы]?|остановлен[аоы]?|приостановлен[аоы]?|снят[аоы]?|выполнен[аоы]?|отмен[её]н[аоы]?|не\s*актуальн[аоы]?)|(?:уже\s+|больше\s+)?не\s*актуальн[аоы]?|(?:исполнител[ья]|разработчик|дизайнер|специалист|кандидат|подрядчик|человек|мастер|фрилансер)\s+(?:уже\s+)?(?:найд[её]н[аоы]?|выбран[аоы]?|определ[её]н[аоы]?|взят[аоы]?)|уже\s+нашл[иа]\s+(?:исполнител|разработчик|дизайнер|специалист|человек|подрядчик)|отклик(?:и|ов)\s+(?:больше\s+)?(?:не\s+принимаются|закрыты|остановлены|завершены)|при[её]м\s+(?:заявок|откликов)\s+(?:закрыт|заверш[её]н|остановлен)|стоп[\s-]*(?:набор|отклики|заявки|поиск)|❌\s*(?:закрыт|ваканси|заказ|не\s*актуальн|стоп)|\b(?:closed|position\s+filled|no\s+longer\s+(?:open|accepting|relevant))\b)/i;

const SPAM_JUNK_RE = /(?:@bigboss1ik|инфобуст|платн(?:ой|ая|ую)\s+подписк|инфографик[аиуе]?\b|помощник\s+дизайнера)/i;

function isOpenOrder(o) {
  const txt = `${o.title || ''} ${o.text || ''}`;
  if (CLOSED_RE.test(txt)) return false;
  if (SPAM_JUNK_RE.test(txt)) return false;
  if (/➖{4,}/.test(o.text || '') && String(o.text || '').split(/➖{4,}/)[0].trim().length < 120) return false;
  if (o.date) {
    const ts = Date.parse(o.date);
    if (Number.isFinite(ts) && Date.now() - ts > 7 * 86400 * 1000) return false;
  }
  return true;
}

function filterOrders(orders, niche, mode) {
  let list = orders.filter((o) => {
    if (!isOpenOrder(o)) return false;
    if (niche !== 'all') {
      const tags = Array.isArray(o.tags) && o.tags.length ? o.tags : [o.niche || 'dev'];
      if (!tags.includes(niche)) return false;
    }
    if (mode === 'b' && !(o.budgetRub > 0)) return false;
    if (mode === 'c' && !(o.contacts && o.contacts.length)) return false;
    return true;
  });
  if (mode === 'b') {
    list.sort((a, b) => (b.budgetRub || 0) - (a.budgetRub || 0) || (b.date || '').localeCompare(a.date || ''));
  } else {
    list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }
  return list;
}

function newYearPhraseMsk() {
  // Moscow time (UTC+3): Dec 31 -> С наступающим, Jan 1..7 -> С Новым годом, auto-off from Jan 8
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  if (m === 12 && day === 31) return 'С наступающим Новым годом!';
  if (m === 1 && day >= 1 && day <= 7) return 'С Новым годом!';
  return '';
}

function buildQuickDmText(profile, order) {
  const first = (profile.name || 'Вячеслав').split(/[·\s]/)[0].trim();
  const niche = order.niche || 'dev';
  const ny = newYearPhraseMsk();
  const nyPart = ny ? ` ${ny}` : '';
  const intro = {
    site: 'делаю сайты и лендинги под ключ (адаптив под телефон и ПК, быстрая загрузка).',
    bot: 'разрабатываю Telegram-ботов и Mini Apps под ключ (Python, API, админки, оплаты).',
    ai: 'делаю парсеры, скрипты и ИИ-автоматизации под ключ.',
    design: 'делаю дизайн и сразу собираю рабочую вёрстку под телефон и ПК.',
  }[niche] || 'занимаюсь разработкой сайтов и Telegram-ботов под ключ.';
  const parts = [
    `Здравствуйте!${nyPart} Увидел ваш запрос («${String(order.title || '').slice(0, 65)}»).`,
    `Я ${first}, ${intro}`,
  ];
  if (profile.demo && (niche === 'site' || niche === 'design' || niche === 'dev')) {
    parts.push(`Пример живого сайта: ${profile.demo}`);
  }
  parts.push('Задача ещё актуальна? Можем коротко обсудить детали и сроки здесь в чате.');
  return parts.join('\n\n');
}

function formatOrdersPage(feed, niche, mode, page, profile) {
  const all = filterOrders(feed.orders || [], niche, mode);
  const pageSize = 5;
  const totalPages = Math.max(1, Math.ceil(all.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = all.slice(safePage * pageSize, safePage * pageSize + pageSize);

  const modeLabel = mode === 'b' ? ' · только с бюджетом' : mode === 'c' ? ' · с @контактом' : '';
  const header = `<b>${esc(NICHE_NAMES[niche] || 'Заказы')}${modeLabel}</b> (${all.length}) · стр. ${safePage + 1}/${totalPages}`;

  if (!slice.length) {
    return {
      text: `${header}\n\nПо этому фильтру пока нет заказов. Попробуй сбросить фильтр или выбрать другую нишу.`,
      keyboard: {
        inline_keyboard: [
          [{ text: 'Сбросить фильтр', callback_data: `ord:${niche}:a:0` }],
          [{ text: '🔄 Обновить', callback_data: `ref:${niche}:${mode}:0` }],
        ],
      },
    };
  }

  const blocks = slice.map((o, idx) => {
    const num = safePage * pageSize + idx + 1;
    const age = fmtAge(o.date);
    const meta = [esc(o.source), o.budget ? `<b>${esc(o.budget)}</b>` : '', age].filter(Boolean).join(' · ');
    let snippet = String(o.text || '').replace(/\s+/g, ' ').trim();
    if (snippet.length > 165) snippet = snippet.slice(0, 162).trim() + '…';
    let contactPart = '';
    if (o.contacts && o.contacts.length) {
      const handle = String(o.contacts[0]).replace(/^@/, '');
      const dmUrl = `https://t.me/${encodeURIComponent(handle)}?text=${encodeURIComponent(buildQuickDmText(profile, o))}`;
      contactPart = ` · <a href="${esc(dmUrl)}">✉️ Написать @${esc(handle)}</a>`;
    }
    return `<b>${num}. ${esc(o.title)}</b>\n<code>${meta}</code>\n${esc(snippet)}\n👉 <a href="${esc(o.url)}">Открыть заказ</a>${contactPart}`;
  });

  const navRow = [];
  if (safePage > 0) navRow.push({ text: '⬅️ Назад', callback_data: `ord:${niche}:${mode}:${safePage - 1}` });
  if (safePage + 1 < totalPages) navRow.push({ text: 'Ещё 5 ➡️', callback_data: `ord:${niche}:${mode}:${safePage + 1}` });

  const filterRow = [
    { text: mode === 'b' ? '💰 С бюджетом ✓' : '💰 С бюджетом', callback_data: `ord:${niche}:${mode === 'b' ? 'a' : 'b'}:0` },
    { text: mode === 'c' ? '👤 С @контактом ✓' : '👤 С @контактом', callback_data: `ord:${niche}:${mode === 'c' ? 'a' : 'c'}:0` },
  ];
  const utilRow = [
    { text: '✍️ Шаблон отклика', callback_data: `tpl:${niche}` },
    { text: '🔄 Обновить', callback_data: `ref:${niche}:${mode}:${safePage}` },
  ];

  const rows = [];
  if (navRow.length) rows.push(navRow);
  rows.push(filterRow, utilRow);

  return {
    text: `${header}\n\n${blocks.join('\n\n')}`,
    keyboard: { inline_keyboard: rows },
  };
}

function formatAutoPanel(state, profile) {
  const now = Date.now();
  const isRunning = state.active && state.untilTs > now;
  const hbAgeSec = state.lastHeartbeat ? Math.floor((now - state.lastHeartbeat) / 1000) : 999999;
  const daemonOnline = hbAgeSec <= 90;

  const nichesLabel = (profile.niches || [])
    .filter((k) => NICHE_NAMES[k])
    .map((k) => NICHE_NAMES[k])
    .join(', ') || 'не выбраны';

  const statusLine = isRunning
    ? `🟢 <b>Работает</b> · осталось <b>${fmtRemaining(state.untilTs - now)}</b> (до ${fmtTimeBna(state.untilTs)})`
    : `⏸ <b>Остановлен</b>`;

  const daemonLine = daemonOnline
    ? `🟢 Mac-демон онлайн (${hbAgeSec} сек назад)`
    : `🔴 Mac-демон не в сети (включи автоотклик на Маке)`;

  const lines = [
    '<b>🚀 Автоотклик · NEEX Radar</b>',
    '',
    `<b>Статус:</b> ${statusLine}`,
    `<b>Связь:</b> ${daemonLine}`,
    `<b>Лимит за сутки:</b> <b>${state.sentToday} / ${state.dailyLimit}</b> откликов`,
    `<b>Активные ниши:</b> ${esc(nichesLabel)}`,
  ];

  if (isRunning) {
    lines.push(`<b>За эту сессию:</b> отправлено ${state.sessionSent}`);
  } else if (state.lastStatus && state.lastStatus !== 'Остановлен') {
    lines.push(`<b>Последний статус:</b> ${esc(state.lastStatus)}`);
  }

  lines.push(
    '',
    '<i>Защита: пропуск платных ЛС (Stars), паузы 1.5–3.5 мин, разные тексты, автостоп при FloodWait. По окончании придёт отчёт.</i>',
    '',
    isRunning ? 'Управление текущей сессией:' : 'Выбери, на сколько часов запустить автоотклик:',
  );

  const inline_keyboard = isRunning
    ? [
        [
          { text: '🛑 Остановить', callback_data: 'auto:stop' },
          { text: '➕ Ещё +2 ч', callback_data: 'auto:ext:2' },
        ],
        [
          { text: '📋 Лог отправок', callback_data: 'auto:log' },
          { text: '🔄 Обновить', callback_data: 'auto:ref' },
        ],
      ]
    : [
        [
          { text: '⏱ 2 часа', callback_data: 'auto:start:2' },
          { text: '⏱ 4 часа', callback_data: 'auto:start:4' },
        ],
        [
          { text: '⏱ 8 часов', callback_data: 'auto:start:8' },
          { text: '⏱ 12 часов', callback_data: 'auto:start:12' },
        ],
        [
          { text: '📋 Лог отправок', callback_data: 'auto:log' },
          { text: '🔄 Обновить', callback_data: 'auto:ref' },
        ],
      ];

  return { text: lines.join('\n'), keyboard: { inline_keyboard } };
}

function formatAutoLog(state) {
  const recent = (state.recent || []).slice(0, 12);
  if (!recent.length) {
    return {
      text: '<b>📋 Лог автооткликов</b>\n\nПока ни одного автоотклика не отправлено.',
      keyboard: { inline_keyboard: [[{ text: '⬅️ Назад к автоотклику', callback_data: 'auto:ref' }]] },
    };
  }
  const rows = recent.map((item, i) => {
    const t = fmtTimeBna(item.ts);
    const link = item.url ? `<a href="${esc(item.url)}">${esc(item.title || 'Заказ')}</a>` : esc(item.title || 'Заказ');
    return `${i + 1}. <code>${t}</code> · <b>@${esc(String(item.handle || '').replace(/^@/, ''))}</b>\n   ${link}`;
  });
  return {
    text: `<b>📋 Последние автоотклики (${state.sentToday}/${state.dailyLimit} сегодня):</b>\n\n${rows.join('\n\n')}`,
    keyboard: { inline_keyboard: [[{ text: '⬅️ Назад к автоотклику', callback_data: 'auto:ref' }]] },
  };
}

function formatProfileMessage(profile, feed) {
  const counts = { site: 0, bot: 0, ai: 0, design: 0 };
  for (const o of (feed.orders || []).filter(isOpenOrder)) {
    const tags = Array.isArray(o.tags) && o.tags.length ? o.tags : [o.niche || 'dev'];
    for (const k of Object.keys(counts)) {
      if (tags.includes(k)) counts[k]++;
    }
  }
  const totalOpen = (feed.orders || []).filter(isOpenOrder).length;
  const has = (k) => profile.niches.includes(k);
  const text = [
    '<b>👤 Твой профиль · NEEX Radar</b>',
    '',
    `<b>Имя / студия:</b> ${esc(profile.name)}`,
    `<b>Демо / портфолио:</b> ${profile.demo ? esc(profile.demo) : 'не указано'}`,
    `<b>Подпись в отклик:</b> ${esc(profile.note)}`,
    `<b>Авто-уведомления:</b> ${profile.alerts ? 'Вкл 🔔' : 'Пауза 🔕'}`,
    '',
    `<b>Сейчас в ленте (${totalOpen}):</b>`,
    `• Сайты: ${counts.site}  |  Боты / TMA: ${counts.bot}`,
    `• ИИ / Парсеры: ${counts.ai}  |  Веб-дизайн: ${counts.design}`,
    '',
    'Нажимай кнопки ниже, чтобы настроить ниши и профиль (они же используются для автоотклика):',
  ].join('\n');

  const keyboard = {
    inline_keyboard: [
      [
        { text: `🌐 Сайты ${has('site') ? '✅' : '⬜️'}`, callback_data: 'tog:site' },
        { text: `🤖 Боты ${has('bot') ? '✅' : '⬜️'}`, callback_data: 'tog:bot' },
      ],
      [
        { text: `⚡️ ИИ ${has('ai') ? '✅' : '⬜️'}`, callback_data: 'tog:ai' },
        { text: `🎨 Дизайн ${has('design') ? '✅' : '⬜️'}`, callback_data: 'tog:design' },
      ],
      [
        { text: profile.alerts ? '🔔 Уведомления: Вкл' : '🔕 Уведомления: Пауза', callback_data: 'tog:alerts' },
      ],
      [
        { text: '✏️ Имя', callback_data: 'edit:name' },
        { text: '🔗 Ссылка на демо', callback_data: 'edit:demo' },
        { text: '📝 Подпись', callback_data: 'edit:note' },
      ],
    ],
  };
  return { text, keyboard };
}

function buildTemplate(profile, niche) {
  const first = (profile.name || 'Вячеслав').split(/[·\s]/)[0].trim();
  const intro = {
    site: 'занимаюсь разработкой сайтов и лендингов под ключ.',
    bot: 'разрабатываю Telegram-ботов и Mini Apps под ключ.',
    ai: 'делаю ИИ-автоматизации, парсеры и скрипты под ключ.',
    design: 'делаю веб-дизайн и сразу собираю рабочую вёрстку под телефон и ПК.',
    all: 'занимаюсь разработкой сайтов, Telegram-ботов и ИИ-инструментов.',
  }[niche] || 'занимаюсь разработкой сайтов и ботов.';

  const ny = newYearPhraseMsk();
  const nyPart = ny ? ` ${ny}` : '';
  const lines = [
    `Здравствуйте!${nyPart} Увидел ваш запрос.`,
    '',
    `Я ${first}, ${intro} ${profile.note || ''}`.trim(),
  ];
  if (profile.demo) lines.push(`Пример живой работы: ${profile.demo}`);
  lines.push('');
  lines.push('Подскажите, задача ещё актуальна? Если да, обсудим детали и сроки.');
  return `<b>✍️ Шаблон отклика (${esc(NICHE_NAMES[niche] || 'Общий')}):</b>\n<i>Нажми на текст ниже, чтобы скопировать</i>\n\n<code>${esc(lines.join('\n'))}</code>`;
}

function formatHelp() {
  return [
    '<b>Команды NEEX Radar:</b>',
    '',
    '/start — открыть панель кнопок',
    '/fresh — все свежие заказы',
    '/bots — Telegram-боты и Mini Apps',
    '/sites — сайты и лендинги',
    '/ai — ИИ, парсеры и скрипты',
    '/design — веб-дизайн',
    '/auto — запуск, таймер и лог автоотклика',
    '/profile — профиль, ссылка на демо и ниши',
    '/help — этот список команд',
  ].join('\n');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Health check
    if (request.method === 'GET' && url.pathname === '/') {
      return new Response('NEEX Warm Radar Bot OK', { status: 200 });
    }

    // Export user preferences for radar.py cron (protected by WEBHOOK_SECRET)
    if (request.method === 'GET' && url.pathname === '/prefs') {
      if (url.searchParams.get('secret') !== env.WEBHOOK_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      const ids = String(env.ALLOWED_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
      const result = {};
      for (const id of ids) {
        result[id] = await loadProfile(env, id);
      }
      return Response.json(result);
    }

    // Mac Telethon daemon: poll auto-reply state + profiles
    if (request.method === 'GET' && url.pathname === '/auto-state') {
      const secret = request.headers.get('X-Radar-Secret') || url.searchParams.get('secret');
      if (secret !== env.WEBHOOK_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      const state = await loadAutoState(env);
      const profile = await loadProfile(env, state.chatId || '1900212334');
      return Response.json({ state, profile, now: Date.now() });
    }

    // Mac Telethon daemon: report heartbeat / sent reply / finish / error
    if (request.method === 'POST' && url.pathname === '/auto-event') {
      const secret = request.headers.get('X-Radar-Secret') || url.searchParams.get('secret');
      if (secret !== env.WEBHOOK_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      const body = await request.json().catch(() => ({}));
      const now = Date.now();

      // Store heartbeat in its own KV key so eventual consistency never overwrites active auto:state!
      if (body.type === 'heartbeat') {
        await env.RADAR_KV.put('auto:hb', JSON.stringify({
          ts: now,
          status: body.status ? String(body.status).slice(0, 120) : '',
        }));
        return Response.json({ ok: true, ts: now });
      }

      const state = await loadAutoState(env);
      state.lastHeartbeat = now;
      await env.RADAR_KV.put('auto:hb', JSON.stringify({ ts: now }));

      if (body.type === 'sent') {
        state.sentToday = (state.sentToday || 0) + 1;
        state.sessionSent = (state.sessionSent || 0) + 1;
        state.lastStatus = `Отправлен отклик @${String(body.handle || '').replace(/^@/, '')}`;
        state.recent = [
          {
            ts: now,
            handle: String(body.handle || '').replace(/^@/, ''),
            title: String(body.title || '').slice(0, 90),
            url: String(body.url || ''),
            niche: String(body.niche || ''),
          },
          ...(state.recent || []),
        ].slice(0, 25);
        await saveAutoState(env, state);

        if (body.notify !== false && state.chatId) {
          const handle = String(body.handle || '').replace(/^@/, '');
          const link = body.url ? `<a href="${esc(body.url)}">${esc(body.title || 'Открыть заказ')}</a>` : esc(body.title || '');
          await tg(env.BOT_TOKEN, 'sendMessage', {
            chat_id: state.chatId,
            text: `✅ <b>Автоотклик #${state.sentToday}/${state.dailyLimit}</b> → @${esc(handle)}\n${link}`,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            disable_notification: true,
          });
        }
        return Response.json({ ok: true, state });
      }

      if (body.type === 'finish' || body.type === 'error') {
        const wasActive = state.active;
        const sentInSession = state.sessionSent || 0;
        const hours = state.hours || 0;
        const reason = String(body.reason || (body.type === 'error' ? 'Пауза по защите' : 'Время вышло'));
        state.active = false;
        state.untilTs = 0;
        state.lastStatus = reason.slice(0, 120);
        await saveAutoState(env, state);

        if (wasActive && state.chatId) {
          const sessionList = (state.recent || []).slice(0, Math.min(sentInSession, 10)).map((it, i) => {
            const link = it.url ? `<a href="${esc(it.url)}">${esc(it.title || 'Заказ')}</a>` : esc(it.title || '');
            return `${i + 1}. @${esc(it.handle)} — ${link}`;
          });
          const header = body.type === 'error'
            ? `⚠️ <b>Автоотклик поставлен на паузу</b>`
            : `🏁 <b>Автоотклик завершён (${hours} ч)</b>`;
          const summary = [
            header,
            `Причина: ${esc(reason)}`,
            `За сессию отправлено: <b>${sentInSession}</b> (всего за сутки: ${state.sentToday}/${state.dailyLimit})`,
          ];
          if (sessionList.length) {
            summary.push('', '<b>Кому написали:</b>', ...sessionList);
          } else {
            summary.push('', 'Подходящих свежих заказов с прямым @контактом за это время не попалось.');
          }
          await tg(env.BOT_TOKEN, 'sendMessage', {
            chat_id: state.chatId,
            text: summary.join('\n'),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: MAIN_KEYBOARD,
          });
        }
        return Response.json({ ok: true, state });
      }

      return Response.json({ ok: true, state });
    }

    // Telegram Webhook
    if (request.method === 'POST' && url.pathname === '/webhook') {
      const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
      if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) {
        return new Response('Forbidden', { status: 403 });
      }

      const update = await request.json().catch(() => null);
      if (!update) return new Response('OK');

      const allowed = new Set(String(env.ALLOWED_IDS || '').split(',').map((s) => s.trim()).filter(Boolean));
      const token = env.BOT_TOKEN;

      // 1. Handle inline button clicks
      if (update.callback_query) {
        const cq = update.callback_query;
        const chatId = String(cq.message?.chat?.id || '');
        const msgId = cq.message?.message_id;
        const data = String(cq.data || '');

        if (!allowed.has(chatId)) {
          await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Нет доступа', show_alert: true });
          return new Response('OK');
        }

        try {
          if (data.startsWith('ord:') || data.startsWith('ref:')) {
            const [kind, niche, mode, pageStr] = data.split(':');
            const [feed, profile] = await Promise.all([loadOrders(env, kind === 'ref'), loadProfile(env, chatId)]);
            const view = formatOrdersPage(feed, niche, mode, Number(pageStr) || 0, profile);
            await tg(token, 'editMessageText', {
              chat_id: chatId,
              message_id: msgId,
              text: view.text,
              parse_mode: 'HTML',
              disable_web_page_preview: true,
              reply_markup: view.keyboard,
            });
            await tg(token, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: kind === 'ref' ? 'Лента обновлена' : undefined,
            });
          } else if (data.startsWith('tpl:')) {
            const niche = data.slice(4);
            const profile = await loadProfile(env, chatId);
            await tg(token, 'sendMessage', {
              chat_id: chatId,
              text: buildTemplate(profile, niche),
              parse_mode: 'HTML',
              disable_web_page_preview: true,
              reply_markup: MAIN_KEYBOARD,
            });
            await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id });
          } else if (data.startsWith('auto:')) {
            const parts = data.split(':');
            const action = parts[1];
            const [state, profile] = await Promise.all([loadAutoState(env), loadProfile(env, chatId)]);
            const now = Date.now();

            if (action === 'start') {
              const hours = Math.max(1, Math.min(24, Number(parts[2]) || 4));
              if (state.sentToday >= state.dailyLimit) {
                await tg(token, 'answerCallbackQuery', {
                  callback_query_id: cq.id,
                  text: `Дневной лимит ${state.dailyLimit}/${state.dailyLimit} уже исчерпан`,
                  show_alert: true,
                });
                return new Response('OK');
              }
              state.active = true;
              state.chatId = chatId;
              state.startedAt = now;
              state.untilTs = now + hours * 3600 * 1000;
              state.hours = hours;
              state.sessionSent = 0;
              state.sessionSkipped = 0;
              state.lastStatus = `Запущен на ${hours} ч`;
              await saveAutoState(env, state);
              const view = formatAutoPanel(state, profile);
              await tg(token, 'editMessageText', {
                chat_id: chatId,
                message_id: msgId,
                text: view.text,
                parse_mode: 'HTML',
                disable_web_page_preview: true,
                reply_markup: view.keyboard,
              });
              await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id, text: `Автоотклик запущен на ${hours} ч` });
            } else if (action === 'ext') {
              const addH = Math.max(1, Math.min(12, Number(parts[2]) || 2));
              if (state.active) {
                state.untilTs = Math.max(now, state.untilTs) + addH * 3600 * 1000;
                state.hours = (state.hours || 0) + addH;
                state.lastStatus = `Продлён на +${addH} ч`;
                await saveAutoState(env, state);
              }
              const view = formatAutoPanel(state, profile);
              await tg(token, 'editMessageText', {
                chat_id: chatId,
                message_id: msgId,
                text: view.text,
                parse_mode: 'HTML',
                disable_web_page_preview: true,
                reply_markup: view.keyboard,
              });
              await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id, text: `Продлено на +${addH} ч` });
            } else if (action === 'stop') {
              state.active = false;
              state.untilTs = 0;
              state.lastStatus = 'Остановлен вручную';
              await saveAutoState(env, state);
              const view = formatAutoPanel(state, profile);
              await tg(token, 'editMessageText', {
                chat_id: chatId,
                message_id: msgId,
                text: view.text,
                parse_mode: 'HTML',
                disable_web_page_preview: true,
                reply_markup: view.keyboard,
              });
              await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Автоотклик остановлен' });
            } else if (action === 'log') {
              const view = formatAutoLog(state);
              await tg(token, 'editMessageText', {
                chat_id: chatId,
                message_id: msgId,
                text: view.text,
                parse_mode: 'HTML',
                disable_web_page_preview: true,
                reply_markup: view.keyboard,
              });
              await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id });
            } else {
              const view = formatAutoPanel(state, profile);
              await tg(token, 'editMessageText', {
                chat_id: chatId,
                message_id: msgId,
                text: view.text,
                parse_mode: 'HTML',
                disable_web_page_preview: true,
                reply_markup: view.keyboard,
              });
              await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Обновлено' });
            }
          } else if (data.startsWith('tog:')) {
            const key = data.slice(4);
            const profile = await loadProfile(env, chatId);
            if (key === 'alerts') {
              profile.alerts = !profile.alerts;
            } else if (['site', 'bot', 'ai', 'design'].includes(key)) {
              if (profile.niches.includes(key)) {
                profile.niches = profile.niches.filter((n) => n !== key);
              } else {
                profile.niches.push(key);
              }
            }
            await saveProfile(env, chatId, profile);
            const feed = await loadOrders(env, false);
            const view = formatProfileMessage(profile, feed);
            await tg(token, 'editMessageText', {
              chat_id: chatId,
              message_id: msgId,
              text: view.text,
              parse_mode: 'HTML',
              disable_web_page_preview: true,
              reply_markup: view.keyboard,
            });
            await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Сохранено' });
          } else if (data.startsWith('edit:')) {
            const field = data.slice(5);
            const profile = await loadProfile(env, chatId);
            profile.awaiting = field;
            await saveProfile(env, chatId, profile);
            const prompts = {
              name: 'Напиши новое имя / название студии (например: Вячеслав · NEEX):',
              demo: 'Пришли новую ссылку на портфолио или живое демо:',
              note: 'Напиши короткую подпись, которая будет подставляться в шаблон отклика:',
            };
            await tg(token, 'sendMessage', {
              chat_id: chatId,
              text: prompts[field] || 'Введи новое значение:',
              reply_markup: { force_reply: true },
            });
            await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id });
          }
        } catch (err) {
          await tg(token, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Ошибка обновления' });
        }
        return new Response('OK');
      }

      // 2. Handle text messages, commands & Reply Keyboard taps
      const msg = update.message;
      if (!msg || !msg.text) return new Response('OK');
      const chatId = String(msg.chat?.id || '');
      const text = msg.text.trim();
      const cmd = text.split(/\s+/)[0].split('@')[0].toLowerCase();

      if (!allowed.has(chatId)) {
        await tg(token, 'sendMessage', { chat_id: chatId, text: 'Это личный бот-радар.' });
        return new Response('OK');
      }

      const profile = await loadProfile(env, chatId);

      // Handle awaiting profile edit input (unless user tapped a menu button or command)
      if (profile.awaiting && !text.startsWith('/') && !NICHE_BUTTONS[text] && text !== '👤 Профиль' && text !== '🚀 Автоотклик') {
        const field = profile.awaiting;
        if (field === 'name') profile.name = text.slice(0, 80);
        if (field === 'demo') profile.demo = text.slice(0, 200);
        if (field === 'note') profile.note = text.slice(0, 300);
        profile.awaiting = null;
        await saveProfile(env, chatId, profile);
        const feed = await loadOrders(env, false);
        const view = formatProfileMessage(profile, feed);
        await tg(token, 'sendMessage', {
          chat_id: chatId,
          text: '✅ Профиль обновлён.\n\n' + view.text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: MAIN_KEYBOARD,
        });
        await tg(token, 'sendMessage', {
          chat_id: chatId,
          text: 'Настройки профиля:',
          reply_markup: view.keyboard,
        });
        return new Response('OK');
      }

      if (profile.awaiting) {
        profile.awaiting = null;
        await saveProfile(env, chatId, profile);
      }

      if (cmd === '/start' || cmd === '/menu') {
        await tg(token, 'sendMessage', {
          chat_id: chatId,
          text: (
            '<b>NEEX Radar готов.</b>\n\n'
            + 'Используй кнопки под строкой ввода или команды <code>/</code>:\n'
            + '• /bots, /sites, /ai, /design, /fresh — заказы по нишам\n'
            + '• /auto — запуск автоотклика на 2–12 часов (до 20/сутки)\n'
            + '• /profile — профиль и ссылка на демо'
          ),
          parse_mode: 'HTML',
          reply_markup: MAIN_KEYBOARD,
        });
        return new Response('OK');
      }

      if (cmd === '/help') {
        await tg(token, 'sendMessage', {
          chat_id: chatId,
          text: formatHelp(),
          parse_mode: 'HTML',
          reply_markup: MAIN_KEYBOARD,
        });
        return new Response('OK');
      }

      if (text === '🚀 Автоотклик' || cmd === '/auto') {
        const state = await loadAutoState(env);
        const view = formatAutoPanel(state, profile);
        await tg(token, 'sendMessage', {
          chat_id: chatId,
          text: view.text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: view.keyboard,
        });
        return new Response('OK');
      }

      if (text === '👤 Профиль' || cmd === '/profile') {
        const feed = await loadOrders(env, false);
        const view = formatProfileMessage(profile, feed);
        await tg(token, 'sendMessage', {
          chat_id: chatId,
          text: view.text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: view.keyboard,
        });
        return new Response('OK');
      }

      const targetNiche = NICHE_BUTTONS[text] || NICHE_COMMANDS[cmd];
      if (targetNiche) {
        const feed = await loadOrders(env, false);
        const view = formatOrdersPage(feed, targetNiche, 'a', 0, profile);
        await tg(token, 'sendMessage', {
          chat_id: chatId,
          text: view.text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: view.keyboard,
        });
        return new Response('OK');
      }

      // Fallback: show keyboard
      await tg(token, 'sendMessage', {
        chat_id: chatId,
        text: 'Выбери нишу, «🚀 Автоотклик» или команду через / 👇',
        reply_markup: MAIN_KEYBOARD,
      });
      return new Response('OK');
    }

    return new Response('Not Found', { status: 404 });
  },
};
