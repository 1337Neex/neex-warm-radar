#!/usr/bin/env python3
"""
Neex Warm Radar — бесплатный мониторинг свежих заказов из открытых Telegram-каналов
(t.me/s/...) и открытых бесплатных бирж (CodeLance, WorkInk) с доставкой в Telegram
и генерацией JSON-ленты (docs/orders.json) для веб-панели.
"""
import argparse
import concurrent.futures
import datetime
import html
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path

CONFIG_DIR = Path.home() / '.config' / 'neex-warm-radar'
ENV_FILE = CONFIG_DIR / 'env'
SEEN_FILE = Path(os.environ.get('RADAR_SEEN', str(CONFIG_DIR / 'seen.json')))
CHANNELS_FILE = Path(os.environ.get('RADAR_CHANNELS', str(CONFIG_DIR / 'channels.txt')))
ORDERS_OUT = Path(os.environ.get('RADAR_ORDERS_OUT', str(Path(__file__).resolve().parent / 'docs' / 'orders.json')))

DEFAULT_CHANNELS = [
    'zakaz_design',
    'program_job',
    'dnative_job',
    'theyseeku',
    'normrabota',
    'job_for_bots',
    'designer_ru',
    'webdesign_jobs',
]

UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

TARGET_RE = re.compile(
    r'(?:сайт|лендинг|landing|редизайн|интернет[\s-]магазин|в[её]рстк|веб[\s-]дизайн|web[\s-]?design|'
    r'ui/ux|ux/ui|figma|фигм|tilda|тильд|wordpress|webflow|frontend|фронтенд|react|next\.?js|'
    r'(?:телеграм|telegram|тг|чат)[\s-]*(?:мини[\s-]*)?(?:бот|mini[\s-]*app|мини[\s-]*прилож)|'
    r'бот.{0,20}(?:telegram|телеграм|тг)|парсер|парсинг|скрипт|автоматизац|ии[\s-]агент|ai[\s-]agent|веб[\s-]разработ)',
    re.I
)

SELLER_SPAM_RE = re.compile(
    r'(?:^(?:#?(?:резюме|услуги|ищуработу|ищузаказы)\b|разработаю|создам|сделаю|напишу|разрабатываю|предлагаю|выполняю|оказываю|ищу\s+(?:заказы|работу|клиентов))|'
    r'что\s+я\s+умею|чем\s+могу\s+помочь|мои\s+услуги|частный.{0,25}разработчик|без\s+посредников\s+и\s+агентских|ищу\s+подработку|возьму\s+в\s+работу\s+проекты)',
    re.I
)

JUNK_RE = re.compile(
    r'(?:карточк[аи]\s+(?:для\s+)?(?:wb|вб|wildberries|ozon|озон|маркетплейс)|инфографик[аи]\s+(?:для\s+)?(?:wb|вб|ozon|маркетплейс)|'
    r'\b1с\b|1с[\s-]разработчик|в\s+офис\s+(?:г\.|москва|спб)|официальное\s+трудоустройство.{0,30}в\s+офис|'
    r'риелтор|холодные\s+звонки|менеджер\s+по\s+(?:продажам|поиску\s+клиентов|работе\s+с\s+клиентами)|'
    r'smm[\s-]*менеджер|смм[\s-]*менеджер|таргетолог|копирайтер|курьер|водитель)',
    re.I
)

BUYER_HINT_RE = re.compile(
    r'(?:нуж(?:ен|на|ны|но)|необходимо|требу(?:ется|ются)|ищу|ищем|задача|проект|заказ|'
    r'сделать|создать|разработать|доработать|переделать|сверстать|настроить|редизайн|бюджет|оплата|сроки|тз\b|вакансия)',
    re.I
)

# Niche classification patterns
NICHE_RULES = [
    ('bot', re.compile(r'(?:телеграм|telegram|тг|чат)[\s-]*(?:мини[\s-]*)?(?:бот|mini[\s-]*app|мини[\s-]*прилож)|бот.{0,20}(?:telegram|телеграм|тг)|aiogram|telebot|grammy', re.I)),
    ('site', re.compile(r'(?:сайт|лендинг|landing|редизайн|интернет[\s-]магазин|в[её]рстк|tilda|тильд|wordpress|webflow|frontend|фронтенд|react|next\.?js|html|css)', re.I)),
    ('ai', re.compile(r'(?:ии[\s-]агент|ai[\s-]agent|нейросет|вайбкод|vibe[\s-]?cod|chatgpt|llm|автоматизац|парсер|парсинг|скрипт|n8n|make\.com)', re.I)),
    ('design', re.compile(r'(?:веб[\s-]дизайн|web[\s-]?design|ui/ux|ux/ui|figma|фигм|дизайнер|макет\s+сайт|прототип)', re.I)),
]

NICHE_LABELS = {
    'site': 'Сайты',
    'bot': 'Боты / TMA',
    'ai': 'ИИ / Парсеры',
    'design': 'Веб-дизайн',
    'dev': 'Разработка',
}

def classify_niche(text: str, source: str) -> tuple[str, list[str]]:
    tags = []
    if source == '@job_for_bots':
        tags.append('bot')
    for key, rx in NICHE_RULES:
        if rx.search(text) and key not in tags:
            tags.append(key)
    if not tags:
        tags.append('dev')
    # Primary niche priority: bot if explicit bot channel or strong bot lead, else site, ai, design, dev
    primary = tags[0]
    return primary, tags

def extract_budget(text: str) -> tuple[str, int]:
    # Match e.g. "30 000 ₽", "50000 руб", "40к", "от 25 000 до 60 000", "$500"
    m = re.search(r'(?:от\s+)?(\d{1,3}(?:[\s\u00a0]\d{3})+|\d{4,7})\s*(?:₽|руб\.?|р\b|RUB)', text, re.I)
    if m:
        num = int(re.sub(r'\D', '', m.group(1)))
        if 500 <= num <= 50_000_000:
            return f'{num:,} ₽'.replace(',', ' '), num
    m2 = re.search(r'(?:бюджет|оплата|ставка|зп|вилка)[^\n]{0,25}?(\d{2,3})\s*[кk]\b', text, re.I)
    if m2:
        num = int(m2.group(1)) * 1000
        return f'{num:,} ₽'.replace(',', ' '), num
    m3 = re.search(r'\$\s*(\d{2,6})|(\d{2,6})\s*(?:\$|usd)', text, re.I)
    if m3:
        raw_n = int(m3.group(1) or m3.group(2))
        if 20 <= raw_n <= 100_000:
            return f'${raw_n:,}'.replace(',', ' '), raw_n * 95
    return '', 0

def extract_title(text: str) -> str:
    for line in text.splitlines():
        clean = re.sub(r'^[#\s🔥⚡️🌕🖥🕹💼💰🚀📌👉✅👋😊➖•—–-]+', '', line).strip()
        # Skip pure hashtag lines
        if not clean or re.fullmatch(r'(?:#[\wа-яА-ЯёЁ]+\s*)+', clean):
            continue
        clean = re.sub(r'\s+', ' ', clean)
        if len(clean) >= 10:
            return clean[:110] + ('…' if len(clean) > 110 else '')
    flat = re.sub(r'\s+', ' ', text).strip()
    return flat[:110] + ('…' if len(flat) > 110 else '')

def load_env():
    env = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding='utf-8').splitlines():
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env

def load_channels():
    if CHANNELS_FILE.exists():
        chs = [l.strip().lstrip('@') for l in CHANNELS_FILE.read_text(encoding='utf-8').splitlines() if l.strip() and not l.strip().startswith('#')]
        if chs:
            return chs
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    CHANNELS_FILE.write_text('\n'.join(DEFAULT_CHANNELS) + '\n', encoding='utf-8')
    return DEFAULT_CHANNELS

def load_seen() -> dict:
    if SEEN_FILE.exists():
        try:
            return json.loads(SEEN_FILE.read_text(encoding='utf-8'))
        except Exception:
            pass
    return {}

def save_seen(seen: dict):
    SEEN_FILE.parent.mkdir(parents=True, exist_ok=True)
    if len(seen) > 4000:
        items = sorted(seen.items(), key=lambda kv: kv[1], reverse=True)[:4000]
        seen = dict(items)
    SEEN_FILE.write_text(json.dumps(seen, ensure_ascii=False), encoding='utf-8')

def fetch_url(url: str, timeout: int = 8) -> str:
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Language': 'ru,en;q=0.9'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(400_000).decode('utf-8', errors='ignore')

def strip_tags(s: str) -> str:
    s = re.sub(r'<br\s*/?>', '\n', s, flags=re.I)
    s = re.sub(r'</p>|</div>', '\n', s, flags=re.I)
    s = re.sub(r'<[^>]+>', '', s)
    s = html.unescape(s)
    s = re.sub(r'[ \t]+', ' ', s)
    s = re.sub(r'\n{3,}', '\n\n', s)
    return s.strip()

def qualifies(text: str) -> bool:
    if not text or len(text) < 25:
        return False
    if not TARGET_RE.search(text):
        return False
    if SELLER_SPAM_RE.search(text):
        return False
    if JUNK_RE.search(text):
        return False
    if not BUYER_HINT_RE.search(text):
        return False
    return True

def extract_contacts(text: str, channel: str) -> list[str]:
    found = []
    for m in re.findall(r'@[A-Za-z][A-Za-z0-9_]{3,31}', text):
        if m.lower().lstrip('@') != channel.lower():
            if m not in found:
                found.append(m)
    return found[:3]

def enrich_item(item: dict) -> dict:
    niche, tags = classify_niche(item['text'], item['source'])
    budget_text, budget_rub = extract_budget(item['text'])
    item['niche'] = niche
    item['tags'] = tags
    item['title'] = extract_title(item['text'])
    item['budget'] = budget_text
    item['budgetRub'] = budget_rub
    return item

def parse_tg_channel(ch: str) -> list[dict]:
    out = []
    try:
        page = fetch_url(f'https://t.me/s/{ch}')
    except Exception:
        return out
    blocks = page.split('tgme_widget_message_wrap')
    for blk in blocks[1:]:
        pm = re.search(r'data-post="([^"]+)"', blk)
        if not pm:
            continue
        post_id = pm.group(1)
        tm = re.search(r'class="tgme_widget_message_text[^"]*"[^>]*>(.*?)</div>', blk, re.S)
        if not tm:
            continue
        text = strip_tags(tm.group(1))
        if not qualifies(text):
            continue
        dm = re.search(r'<time[^>]+datetime="([^"]+)"', blk)
        dt = dm.group(1) if dm else ''
        contacts = extract_contacts(text, ch)
        out.append(enrich_item({
            'id': f'tg:{post_id}',
            'source': f'@{ch}',
            'url': f'https://t.me/{post_id}',
            'date': dt,
            'text': text[:1600],
            'contacts': contacts,
        }))
    return out

def parse_codelance() -> list[dict]:
    out = []
    try:
        page = fetch_url('https://www.codelance.ru/orders/index')
    except Exception:
        return out
    for m in re.finditer(r'<a[^>]+class="[^"]*order-link[^"]*"[^>]+href="(/orders/view\?id=(\d+))"[^>]*>(.*?)</a>', page, re.S):
        href, oid, inner = m.group(1), m.group(2), m.group(3)
        if re.search(r'closed|inactive', inner, re.I):
            continue
        title_m = re.search(r'class="[^"]*card-title[^"]*"[^>]*>(.*?)</', inner, re.S)
        desc_m = re.search(r'class="[^"]*card-text[^"]*"[^>]*>(.*?)</', inner, re.S)
        price_m = re.search(r'class="[^"]*price-display[^"]*"[^>]*>(.*?)</', inner, re.S)
        title = strip_tags(title_m.group(1)) if title_m else ''
        desc = strip_tags(desc_m.group(1)) if desc_m else ''
        price = strip_tags(price_m.group(1)) if price_m else ''
        full = f'{title}\n{desc}'.strip()
        if not qualifies(full):
            continue
        if price:
            full = f'{title} ({price})\n{desc}'.strip()
        out.append(enrich_item({
            'id': f'codelance:{oid}',
            'source': 'CodeLance',
            'url': f'https://www.codelance.ru{href}',
            'date': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'text': full[:1600],
            'contacts': [],
        }))
    return out

def parse_workink() -> list[dict]:
    out = []
    try:
        page = fetch_url('https://workink.ru/birzha')
    except Exception:
        return out
    for m in re.finditer(r'id="desc-(\d+)"(.*?)</div>\s*</div>', page, re.S):
        oid, chunk = m.group(1), m.group(2)
        text = strip_tags(chunk)
        if not qualifies(text):
            continue
        out.append(enrich_item({
            'id': f'workink:{oid}',
            'source': 'WorkInk',
            'url': f'https://workink.ru/make_offer.php?project_id={oid}',
            'date': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'text': text[:1600],
            'contacts': [],
        }))
    return out

def save_orders_feed(scanned_items: list[dict], channels: list[str]):
    existing = {}
    if ORDERS_OUT.exists():
        try:
            old = json.loads(ORDERS_OUT.read_text(encoding='utf-8'))
            for o in old.get('orders', []):
                if o.get('id'):
                    existing[o['id']] = o
        except Exception:
            pass
    for item in scanned_items:
        existing[item['id']] = item
    merged = sorted(existing.values(), key=lambda x: x.get('date') or '', reverse=True)[:250]
    payload = {
        'updatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'sources': [f'@{c}' for c in channels] + ['CodeLance', 'WorkInk'],
        'total': len(merged),
        'orders': merged,
    }
    ORDERS_OUT.parent.mkdir(parents=True, exist_ok=True)
    ORDERS_OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Saved web panel feed: {ORDERS_OUT} ({len(merged)} orders)')

def send_tg(token: str, chat_id: str, item: dict) -> bool:
    snippet = item['text']
    if len(snippet) > 620:
        snippet = snippet[:617].rstrip() + '…'
    niche_lbl = NICHE_LABELS.get(item.get('niche', 'dev'), 'Заказ')
    head = f"<b>[{html.escape(niche_lbl)}]</b> · <code>{html.escape(item['source'])}</code>"
    if item.get('budget'):
        head += f" · <b>{html.escape(item['budget'])}</b>"
    lines = [head, '', html.escape(snippet)]
    if item['contacts']:
        lines.append('')
        lines.append('Контакт: ' + ' '.join(html.escape(c) for c in item['contacts']))
    lines.append('')
    lines.append(f"<a href=\"{html.escape(item['url'])}\">Открыть заказ</a>")

    payload = json.dumps({
        'chat_id': chat_id,
        'text': '\n'.join(lines),
        'parse_mode': 'HTML',
        'disable_web_page_preview': True,
    }).encode('utf-8')
    req = urllib.request.Request(
        f'https://api.telegram.org/bot{token}/sendMessage',
        data=payload,
        headers={'Content-Type': 'application/json'}
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            res = json.loads(r.read().decode('utf-8'))
            return bool(res.get('ok'))
    except Exception as e:
        print(f'TG send error: {e}', file=sys.stderr)
        return False

PANEL_URL = os.environ.get('RADAR_PANEL_URL', 'https://1337neex.github.io/neex-warm-radar/')

def handle_start_commands(token: str, allowed_chats: set[str], seen: dict):
    offset = int(seen.get('_tg_offset', 0))
    url = f'https://api.telegram.org/bot{token}/getUpdates?timeout=0' + (f'&offset={offset}' if offset else '')
    try:
        with urllib.request.urlopen(url, timeout=8) as r:
            updates = json.loads(r.read().decode('utf-8')).get('result', [])
    except Exception:
        return
    max_id = offset
    replied = set()
    for u in updates:
        uid = int(u.get('update_id', 0))
        if uid >= max_id:
            max_id = uid + 1
        msg = u.get('message') or {}
        cid = str(msg.get('chat', {}).get('id', ''))
        txt = (msg.get('text') or '').strip()
        if not cid or cid in replied:
            continue
        if allowed_chats and cid not in allowed_chats:
            continue
        if txt.startswith('/start') or txt.startswith('/panel'):
            payload = json.dumps({
                'chat_id': cid,
                'text': (
                    '<b>NEEX Radar активен.</b>\n\n'
                    'Свежие бесплатные заказы из 8 Telegram-каналов и 2 открытых бирж '
                    'приходят сюда автоматически.\n\n'
                    'Открой панель ниже, чтобы сортировать заказы по нишам (Сайты, Боты, ИИ, Дизайн) '
                    'и копировать готовые отклики в 1 клик:'
                ),
                'parse_mode': 'HTML',
                'reply_markup': {
                    'inline_keyboard': [[
                        {'text': 'Открыть панель заказов', 'web_app': {'url': PANEL_URL}}
                    ]]
                }
            }).encode('utf-8')
            req = urllib.request.Request(
                f'https://api.telegram.org/bot{token}/sendMessage',
                data=payload,
                headers={'Content-Type': 'application/json'}
            )
            try:
                urllib.request.urlopen(req, timeout=8).read()
                replied.add(cid)
            except Exception:
                pass
    if max_id > offset:
        seen['_tg_offset'] = max_id

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--init-latest', type=int, default=0)
    ap.add_argument('--export-only', action='store_true', help='Only update docs/orders.json without sending TG alerts')
    args = ap.parse_args()

    env = load_env()
    token = os.environ.get('BOT_TOKEN') or env.get('BOT_TOKEN', '')
    chat_id = os.environ.get('CHAT_ID') or env.get('CHAT_ID', '')
    channels = load_channels()
    seen = load_seen()

    all_items = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = [ex.submit(parse_tg_channel, ch) for ch in channels]
        futs.append(ex.submit(parse_codelance))
        futs.append(ex.submit(parse_workink))
        for f in concurrent.futures.as_completed(futs):
            try:
                all_items.extend(f.result())
            except Exception:
                pass

    all_items.sort(key=lambda x: x.get('date') or '', reverse=True)
    save_orders_feed(all_items, channels)

    fresh = [x for x in all_items if x['id'] not in seen]
    print(f'Scanned {len(channels)} TG channels + 2 free boards -> matched={len(all_items)}, fresh={len(fresh)}')

    if args.dry_run or args.export_only:
        return

    if not token or not chat_id:
        print('Missing BOT_TOKEN or CHAT_ID', file=sys.stderr)
        sys.exit(1)

    chat_ids = [c.strip() for c in str(chat_id).split(',') if c.strip()]
    handle_start_commands(token, set(chat_ids), seen)

    now_ts = int(time.time())
    to_send = fresh
    if args.init_latest > 0:
        to_send = fresh[:args.init_latest]
        for item in fresh[args.init_latest:]:
            seen[item['id']] = now_ts

    sent_cnt = 0
    for item in reversed(to_send):
        ok_any = False
        for cid in chat_ids:
            if send_tg(token, cid, item):
                ok_any = True
                time.sleep(0.3)
        if ok_any:
            seen[item['id']] = now_ts
            sent_cnt += 1

    save_seen(seen)
    print(f'Sent {sent_cnt} alerts to {len(chat_ids)} chat(s) (total seen={len(seen)})')

if __name__ == '__main__':
    main()
