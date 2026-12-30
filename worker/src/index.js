const DEFAULT_PROFILE = {
  name: 'Вячеслав · NEEX',
  role: 'Сайты, Telegram-боты и ИИ-автоматизация',
  demo: 'https://neex-motors-b1.silkygazelle64.chatgpt.site/',
  note: 'Могу быстро собрать первый экран или рабочий прототип, чтобы вы сразу увидели результат вживую.',
  niches: ['site', 'bot', 'ai', 'design', 'dev'],
  alerts: true,
  awaiting: null, // 'name' | 'demo' | 'note' | null
};

const NICHE_BUTTONS = {
  '🌐 Сайты': 'site',
  '🤖 Боты / TMA': 'bot',
  '⚡️ ИИ / Парсеры': 'ai',
  '🎨 Веб-дизайн': 'design',
  '🔥 Все свежие': 'all',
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
    [{ text: '🔥 Все свежие' }, { text: '👤 Профиль' }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: 'Выбери нишу или профиль…',
};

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

async function loadOrders(env, fresh = false) {
  const url = env.ORDERS_URL + (fresh ? `?t=${Date.now()}` : '');
  const r = await fetch(url, {
    cf: fresh ? { cacheTtl: 0 } : { cacheTtl: 45, cacheEverything: true },
  });
  if (!r.ok) throw new Error(`orders.json HTTP ${r.status}`);
  return r.json();
}

const CLOSED_RE = /(?:(?:ваканси[яи]|заказ|проект|задач[аи]|позици[яи]|поиск|набор|заявк[аи]|тендер|подбор)\s*[:—–-]?\s*(?:уже\s+)?(?:закрыт[аоы]?|заверш[её]н[аоы]?|остановлен[аоы]?|приостановлен[аоы]?|снят[аоы]?|выполнен[аоы]?|отмен[её]н[аоы]?|не\s*актуальн[аоы]?)|(?:уже\s+|больше\s+)?не\s*актуальн[аоы]?|(?:исполнител[ья]|разработчик|дизайнер|специалист|кандидат|подрядчик|человек|мастер|фрилансер)\s+(?:уже\s+)?(?:найд[её]н[аоы]?|выбран[аоы]?|определ[её]н[аоы]?|взят[аоы]?)|уже\s+нашл[иа]\s+(?:исполнител|разработчик|дизайнер|специалист|человек|подрядчик)|отклик(?:и|ов)\s+(?:больше\s+)?(?:не\s+принимаются|закрыты|остановлены|завершены)|при[её]м\s+(?:заявок|откликов)\s+(?:закрыт|заверш[её]н|остановлен)|стоп[\s-]*(?:набор|отклики|заявки|поиск)|❌\s*(?:закрыт|ваканси|заказ|не\s*актуальн|стоп)|\b(?:closed|position\s+filled|no\s+longer\s+(?:open|accepting|relevant))\b)/i;

function isOpenOrder(o) {
  const txt = `${o.title || ''} ${o.text || ''}`;
  if (CLOSED_RE.test(txt)) return false;
  if (/@bigboss1ik/i.test(txt)) return false;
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

function formatOrdersPage(feed, niche, mode, page) {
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
    if (snippet.length > 170) snippet = snippet.slice(0, 167).trim() + '…';
    const contact = o.contacts && o.contacts.length ? ` · ${esc(o.contacts[0])}` : '';
    return `<b>${num}. ${esc(o.title)}</b>\n<code>${meta}</code>\n${esc(snippet)}\n👉 <a href="${esc(o.url)}">Открыть заказ</a>${contact}`;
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

function formatProfileMessage(profile, feed) {
  const counts = { site: 0, bot: 0, ai: 0, design: 0 };
  for (const o of feed.orders || []) {
    const tags = Array.isArray(o.tags) && o.tags.length ? o.tags : [o.niche || 'dev'];
    for (const k of Object.keys(counts)) {
      if (tags.includes(k)) counts[k]++;
    }
  }
  const has = (k) => profile.niches.includes(k);
  const text = [
    '<b>👤 Твой профиль · NEEX Radar</b>',
    '',
    `<b>Имя / студия:</b> ${esc(profile.name)}`,
    `<b>Демо / портфолио:</b> ${profile.demo ? esc(profile.demo) : 'не указано'}`,
    `<b>Подпись в отклик:</b> ${esc(profile.note)}`,
    `<b>Авто-уведомления:</b> ${profile.alerts ? 'Вкл 🔔' : 'Пауза 🔕'}`,
    '',
    `<b>Сейчас в ленте (${(feed.orders || []).length}):</b>`,
    `• Сайты: ${counts.site}  |  Боты / TMA: ${counts.bot}`,
    `• ИИ / Парсеры: ${counts.ai}  |  Веб-дизайн: ${counts.design}`,
    '',
    'Нажимай кнопки ниже, чтобы настроить ниши и профиль:',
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

  const lines = [
    `Здравствуйте! Увидел ваш запрос.`,
    '',
    `Я ${first}, ${intro} ${profile.note || ''}`.trim(),
  ];
  if (profile.demo) lines.push(`Пример живой работы: ${profile.demo}`);
  lines.push('');
  lines.push('Подскажите, задача ещё актуальна? Если да, обсудим детали и сроки.');
  return `<b>✍️ Шаблон отклика (${esc(NICHE_NAMES[niche] || 'Общий')}):</b>\n<i>Нажми на текст ниже, чтобы скопировать</i>\n\n<code>${esc(lines.join('\n'))}</code>`;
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
            const feed = await loadOrders(env, kind === 'ref');
            const view = formatOrdersPage(feed, niche, mode, Number(pageStr) || 0);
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

      // 2. Handle text messages & Reply Keyboard taps
      const msg = update.message;
      if (!msg || !msg.text) return new Response('OK');
      const chatId = String(msg.chat?.id || '');
      const text = msg.text.trim();

      if (!allowed.has(chatId)) {
        await tg(token, 'sendMessage', { chat_id: chatId, text: 'Это личный бот-радар.' });
        return new Response('OK');
      }

      const profile = await loadProfile(env, chatId);

      // Handle awaiting profile edit input (unless user tapped a menu button or /start)
      if (profile.awaiting && !text.startsWith('/') && !NICHE_BUTTONS[text] && text !== '👤 Профиль') {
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

      if (text === '/start' || text === '/menu') {
        await tg(token, 'sendMessage', {
          chat_id: chatId,
          text: (
            '<b>NEEX Radar готов.</b>\n\n'
            + 'Используй кнопки под строкой ввода, чтобы сразу фильтровать бесплатные заказы по нишам '
            + '(Сайты, Боты, ИИ, Дизайн) или настроить свой профиль.'
          ),
          parse_mode: 'HTML',
          reply_markup: MAIN_KEYBOARD,
        });
        return new Response('OK');
      }

      if (text === '👤 Профиль') {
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

      if (NICHE_BUTTONS[text]) {
        const niche = NICHE_BUTTONS[text];
        const feed = await loadOrders(env, false);
        const view = formatOrdersPage(feed, niche, 'a', 0);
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
        text: 'Выбери нишу или «👤 Профиль» на панели внизу 👇',
        reply_markup: MAIN_KEYBOARD,
      });
      return new Response('OK');
    }

    return new Response('Not Found', { status: 404 });
  },
};
