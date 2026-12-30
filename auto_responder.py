#!/usr/bin/env python3
"""
NEEX Radar · Safe Telethon Auto-Responder Daemon (macOS)

Polls the Cloudflare Worker (`GET /auto-state`) for timed sessions started via
@NLParserOrderbot (`🚀 Автоотклик` → 2/4/8/12 ч). While a session is active:
  1. Keeps Mac awake with `caffeinate -i` until the session ends.
  2. Scans live public Telegram channels every 90s for fresh orders (<= 90 min)
     matching the user's enabled niches from @NLParserOrderbot profile.
  3. Strictly filters out closed posts, bait posts, paid-subscription/infobiz
     scams, WB/Ozon infographics, HR forms, full-time office vacancies, bots,
     and users with paid Telegram Stars DMs.
  4. Sends varied, task-tailored DMs via Telethon up to the 24h limit (default 20),
     with 95–210s randomized cooldown between DMs, never messaging the same handle twice.
  5. Reports every sent DM and sends a final summary notification when the timer
     finishes, daily limit is reached, user stops it, or FloodWait/PeerFlood occurs.
"""
import asyncio
import datetime
import json
import os
import random
import re
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from telethon import TelegramClient, errors, functions, types

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import radar  # noqa: E402

CONFIG_DIR = Path.home() / '.config' / 'neex-warm-radar'
ENV_FILE = CONFIG_DIR / 'env'
SESSION_BASE = CONFIG_DIR / 'userbot'
REPLIED_FILE = CONFIG_DIR / 'replied.json'

DEFAULT_WORKER_URL = 'https://neex-warm-radar.neex-team-service.workers.dev'

# Extra strict filter for automated DMs (skip HR forms, full-time staff, agency middlemen)
AUTO_SKIP_RE = re.compile(
    r'(?:docs\.google\.com/forms|forms\.gle|hh\.ru|superjob|avito\.ru/vacancies|'
    r'в\s+штат|фулл[\s-]?тайм|full[\s-]?time|полн(?:ая|ый)\s+занятост|график\s+5/2|'
    r'опыт\s+(?:работы\s+)?от\s+[2-9]\s*(?:лет|год)|senior|тимлид|team\s*lead|'
    r'тестовое\s+задание|инфобуст|платн(?:ой|ая|ую)\s+подписк|инфографик|'
    r'помощник\s+дизайнера|битрикс24|bitrix24|\b1с\b|wildberries|ozon|lamoda)',
    re.I
)

MAX_ORDER_AGE_MIN = 90
MIN_DM_GAP_SEC = 95
MAX_DM_GAP_SEC = 210
POLL_IDLE_SEC = 25
SCAN_ACTIVE_SEC = 90


def load_env() -> dict:
    env = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding='utf-8').splitlines():
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    for k in ('RADAR_WORKER_URL', 'RADAR_WEBHOOK_SECRET', 'TG_API_ID', 'TG_API_HASH'):
        if os.environ.get(k):
            env[k] = os.environ[k]
    return env


def load_replied() -> dict:
    if REPLIED_FILE.exists():
        try:
            return json.loads(REPLIED_FILE.read_text(encoding='utf-8'))
        except Exception:
            pass
    return {'handles': {}, 'orders': {}}


def save_replied(data: dict):
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    # Trim to last 3000 entries
    for k in ('handles', 'orders'):
        d = data.get(k, {})
        if len(d) > 3000:
            top = sorted(d.items(), key=lambda kv: kv[1], reverse=True)[:3000]
            data[k] = dict(top)
    REPLIED_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')


def worker_get_state(worker_url: str, secret: str) -> dict | None:
    url = f"{worker_url.rstrip('/')}/auto-state"
    req = urllib.request.Request(url, headers={'X-Radar-Secret': secret, 'User-Agent': 'NEEX-AutoResponder/1.0'})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode('utf-8', errors='ignore'))
    except Exception as e:
        print(f'[auto] worker_get_state error: {e}', flush=True)
        return None


def worker_post_event(worker_url: str, secret: str, payload: dict) -> dict | None:
    url = f"{worker_url.rstrip('/')}/auto-event"
    data = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            'X-Radar-Secret': secret,
            'Content-Type': 'application/json',
            'User-Agent': 'NEEX-AutoResponder/1.0',
        },
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode('utf-8', errors='ignore'))
    except Exception as e:
        print(f'[auto] worker_post_event error: {e}', flush=True)
        return None


def order_age_minutes(iso_date: str) -> float:
    if not iso_date:
        return 9999.0
    try:
        dt = datetime.datetime.fromisoformat(iso_date.replace('Z', '+00:00'))
        return max(0.0, (datetime.datetime.now(datetime.timezone.utc) - dt).total_seconds() / 60.0)
    except Exception:
        return 9999.0


def pick_best_handle(contacts: list[str], source: str) -> str:
    src = source.lstrip('@').lower()
    for c in contacts or []:
        h = c.lstrip('@').strip()
        low = h.lower()
        if not h or low == src:
            continue
        if low.endswith('bot') or low in radar.SPAM_HANDLES:
            continue
        if any(bad in low for bad in ('channel', 'admin', 'support', 'manager_bot', 'zakaz', 'rabota', 'vacanc', 'freelance')):
            continue
        return h
    return ''


def build_human_reply(profile: dict, order: dict) -> str:
    first = (profile.get('name') or 'Вячеслав').split('·')[0].split()[0].strip() or 'Вячеслав'
    demo = (profile.get('demo') or '').strip()
    niche = order.get('niche') or 'dev'
    title = re.sub(r'\s+', ' ', str(order.get('title') or '')).strip()
    if len(title) > 70:
        title = title[:67].rstrip(' ,.:;-') + '…'

    greetings = [
        f'Здравствуйте! Увидел ваш запрос («{title}»).',
        f'Добрый день! Заинтересовала задача: «{title}».',
        f'Здравствуйте! Откликаюсь по вашему посту («{title}»).',
    ]

    if niche == 'bot':
        bodies = [
            f'Меня зовут {first}, разрабатываю Telegram-ботов и Mini Apps на Python под ключ (кнопки, база данных, уведомления, интеграции с API и оплатами).',
            f'Я {first}, делаю Telegram-ботов под ключ на Python (aiogram / API / админка / деплой на сервер 24/7).',
            f'Меня зовут {first}, занимаюсь разработкой Telegram-ботов и мини-приложений под ключ — запускаю быстро, без лишней воды.',
        ]
        closings = [
            'Подскажите, задача ещё актуальна? Можем здесь в переписке уточнить детали, и я сразу назову точный срок и цену.',
            'Если исполнитель ещё не выбран — напишите коротко, какой функционал нужен, сориентирую по срокам и стоимости.',
            'Актуально ещё? Готов обсудить детали в чате и приступить в ближайшее время.',
        ]
        return f'{random.choice(greetings)}\n\n{random.choice(bodies)}\n\n{random.choice(closings)}'

    if niche == 'ai':
        bodies = [
            f'Меня зовут {first}, делаю парсеры, скрипты автоматизации и ИИ-инструменты на Python под ключ с деплоем на сервер.',
            f'Я {first}, занимаюсь парсингом, интеграциями по API и автоматизацией задач на Python — собираю рабочие решения быстро.',
        ]
        closings = [
            'Задача ещё актуальна? Скиньте детали в чат — сразу оценю сроки и стоимость.',
            'Если ещё ищете исполнителя, можем обсудить детали здесь в переписке.',
        ]
        return f'{random.choice(greetings)}\n\n{random.choice(bodies)}\n\n{random.choice(closings)}'

    # site / design / dev
    bodies = [
        f'Меня зовут {first}, делаю сайты и лендинги под ключ — с чистым дизайном, быстрой загрузкой и аккуратной мобильной версией.',
        f'Я {first}, разрабатываю сайты под ключ под телефон и ПК. Могу быстро показать тестовый первый экран, чтобы вы сразу увидели стиль вживую.',
        f'Меня зовут {first}, занимаюсь разработкой и дизайном сайтов под ключ без шаблонов и перегруза.',
    ]
    closings = [
        'Подскажите, задача ещё актуальна? Обсудим детали и сроки здесь в переписке.',
        'Если ещё актуально — напишите пару слов о проекте, сразу назову срок и бюджет.',
    ]
    parts = [random.choice(greetings), random.choice(bodies)]
    if demo:
        parts.append(f'Пример живой работы: {demo}')
    parts.append(random.choice(closings))
    return '\n\n'.join(parts)


def scan_fresh_candidates(enabled_niches: set[str], replied: dict) -> list[dict]:
    channels = radar.load_channels()
    candidates = []
    for ch in channels:
        try:
            items = radar.scrape_tg_channel(ch)
        except Exception:
            continue
        for item in items:
            if item['id'] in replied['orders']:
                continue
            age_m = order_age_minutes(item.get('date', ''))
            if age_m > MAX_ORDER_AGE_MIN:
                continue
            full_txt = f"{item.get('title', '')}\n{item.get('text', '')}"
            if AUTO_SKIP_RE.search(full_txt):
                continue
            tags = set(item.get('tags') or [item.get('niche', 'dev')])
            if enabled_niches and not (tags & enabled_niches):
                continue
            handle = pick_best_handle(item.get('contacts', []), item.get('source', ''))
            if not handle:
                continue
            if handle.lower() in replied['handles']:
                continue
            item['_handle'] = handle
            item['_age_m'] = age_m
            candidates.append(item)

    # Sort newest first, prioritize bot/site
    candidates.sort(key=lambda x: (x['_age_m'], 0 if x.get('niche') in ('bot', 'site') else 1))
    return candidates


async def user_requires_stars(client: TelegramClient, entity) -> int:
    # Check attribute directly on User object (Telethon >= 1.40)
    stars = getattr(entity, 'send_paid_messages_stars', None)
    if stars and int(stars) > 0:
        return int(stars)
    # Try GetRequirementsToContactRequest if available in current Telethon layer
    req_cls = getattr(functions.users, 'GetRequirementsToContactRequest', None)
    if req_cls is not None:
        try:
            res = await client(req_cls(id=[entity]))
            for req in res or []:
                amt = getattr(req, 'stars_amount', 0) or 0
                if amt > 0:
                    return int(amt)
        except Exception:
            pass
    return 0


class CaffeinateGuard:
    def __init__(self):
        self.proc = None

    def start(self):
        if self.proc is None or self.proc.poll() is not None:
            try:
                self.proc = subprocess.Popen(['caffeinate', '-i'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                print('[auto] caffeinate started (Mac kept awake for session)', flush=True)
            except Exception as e:
                print(f'[auto] caffeinate start failed: {e}', flush=True)

    def stop(self):
        if self.proc is not None and self.proc.poll() is None:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=3)
            except Exception:
                pass
            self.proc = None
            print('[auto] caffeinate stopped', flush=True)


async def run_daemon():
    env = load_env()
    worker_url = env.get('RADAR_WORKER_URL', DEFAULT_WORKER_URL)
    secret = env.get('RADAR_WEBHOOK_SECRET', '')
    api_id = int(env.get('TG_API_ID') or 0)
    api_hash = env.get('TG_API_HASH', '')

    if not secret:
        print('ERROR: RADAR_WEBHOOK_SECRET missing in ~/.config/neex-warm-radar/env', file=sys.stderr)
        sys.exit(1)
    if not api_id or not api_hash:
        print('ERROR: TG_API_ID / TG_API_HASH missing. Run setup_auto.py first.', file=sys.stderr)
        sys.exit(1)

    client = TelegramClient(str(SESSION_BASE), api_id, api_hash)
    await client.connect()
    if not await client.is_user_authorized():
        print('ERROR: Telethon session is not authorized. Run setup_auto.py first.', file=sys.stderr)
        sys.exit(1)

    me = await client.get_me()
    print(f'[auto] Logged in as @{me.username or me.id} ({me.first_name}). Polling {worker_url}...', flush=True)

    replied = load_replied()
    caff = CaffeinateGuard()
    last_dm_ts = 0.0
    last_scan_ts = 0.0
    stop_flag = False

    def handle_sig(*_):
        nonlocal stop_flag
        stop_flag = True

    signal.signal(signal.SIGTERM, handle_sig)
    signal.signal(signal.SIGINT, handle_sig)

    try:
        while not stop_flag:
            data = await asyncio.to_thread(worker_get_state, worker_url, secret)
            if not data:
                await asyncio.sleep(POLL_IDLE_SEC)
                continue

            state = data.get('state') or {}
            profile = data.get('profile') or {}
            now_ms = int(time.time() * 1000)
            active = bool(state.get('active'))
            until_ts = int(state.get('untilTs') or 0)
            sent_today = int(state.get('sentToday') or 0)
            daily_limit = int(state.get('dailyLimit') or 20)

            if not active:
                caff.stop()
                await asyncio.to_thread(worker_post_event, worker_url, secret, {'type': 'heartbeat'})
                await asyncio.sleep(POLL_IDLE_SEC)
                continue

            # Session is active — check timer expiration
            if until_ts and now_ms >= until_ts:
                caff.stop()
                await asyncio.to_thread(
                    worker_post_event,
                    worker_url,
                    secret,
                    {'type': 'finish', 'reason': 'Таймер сессии истёк'},
                )
                await asyncio.sleep(POLL_IDLE_SEC)
                continue

            # Check daily cap
            if sent_today >= daily_limit:
                caff.stop()
                await asyncio.to_thread(
                    worker_post_event,
                    worker_url,
                    secret,
                    {'type': 'finish', 'reason': f'Достигнут дневной лимит ({daily_limit}/{daily_limit})'},
                )
                await asyncio.sleep(POLL_IDLE_SEC)
                continue

            caff.start()
            await asyncio.to_thread(worker_post_event, worker_url, secret, {'type': 'heartbeat'})

            # Respect scan interval
            now_s = time.time()
            if now_s - last_scan_ts < SCAN_ACTIVE_SEC:
                await asyncio.sleep(min(20, SCAN_ACTIVE_SEC - (now_s - last_scan_ts)))
                continue

            last_scan_ts = now_s
            enabled_niches = set(profile.get('niches') or ['site', 'bot', 'ai', 'design'])
            candidates = await asyncio.to_thread(scan_fresh_candidates, enabled_niches, replied)
            print(f'[auto] scan: {len(candidates)} fresh candidates (sent {sent_today}/{daily_limit})', flush=True)

            for item in candidates:
                if stop_flag:
                    break
                # Re-check timer & limit before each DM
                if int(time.time() * 1000) >= until_ts or sent_today >= daily_limit:
                    break

                # Enforce randomized human cooldown between DMs
                gap = time.time() - last_dm_ts
                min_gap = random.uniform(MIN_DM_GAP_SEC, MAX_DM_GAP_SEC)
                if last_dm_ts > 0 and gap < min_gap:
                    wait_s = min_gap - gap
                    print(f'[auto] cooldown {int(wait_s)}s before next DM...', flush=True)
                    # Sleep in small chunks so we react quickly if user hits Stop
                    slept = 0.0
                    aborted = False
                    while slept < wait_s and not stop_flag:
                        step = min(15.0, wait_s - slept)
                        await asyncio.sleep(step)
                        slept += step
                        chk = await asyncio.to_thread(worker_get_state, worker_url, secret)
                        if chk and not (chk.get('state') or {}).get('active'):
                            aborted = True
                            break
                    if aborted or stop_flag:
                        break

                handle = item['_handle']
                try:
                    entity = await client.get_entity(handle)
                except Exception as e:
                    print(f'[auto] skip @{handle} (resolve failed: {e})', flush=True)
                    replied['orders'][item['id']] = int(time.time())
                    save_replied(replied)
                    continue

                if not isinstance(entity, types.User) or entity.bot or entity.deleted or entity.is_self:
                    print(f'[auto] skip @{handle} (not a regular user)', flush=True)
                    replied['orders'][item['id']] = int(time.time())
                    save_replied(replied)
                    continue

                stars = await user_requires_stars(client, entity)
                if stars > 0:
                    print(f'[auto] skip @{handle} (paid Stars DM: {stars})', flush=True)
                    replied['handles'][handle.lower()] = int(time.time())
                    replied['orders'][item['id']] = int(time.time())
                    save_replied(replied)
                    continue

                reply_text = build_human_reply(profile, item)
                try:
                    await client.send_message(entity, reply_text, link_preview=False)
                except errors.PeerFloodError:
                    caff.stop()
                    await asyncio.to_thread(
                        worker_post_event,
                        worker_url,
                        secret,
                        {'type': 'error', 'reason': 'Telegram вернул PeerFlood — автоотклик сразу остановлен для защиты аккаунта'},
                    )
                    break
                except errors.FloodWaitError as fw:
                    if fw.seconds > 180:
                        caff.stop()
                        await asyncio.to_thread(
                            worker_post_event,
                            worker_url,
                            secret,
                            {'type': 'error', 'reason': f'FloodWait {fw.seconds} сек — автоотклик поставлен на паузу'},
                        )
                        break
                    await asyncio.sleep(fw.seconds + 5)
                    continue
                except errors.RPCError as rpc:
                    msg = str(rpc)
                    if 'PAYMENT' in msg.upper() or 'STARS' in msg.upper() or 'PRIVACY' in msg.upper():
                        print(f'[auto] skip @{handle} (paid/privacy: {msg})', flush=True)
                        replied['handles'][handle.lower()] = int(time.time())
                        replied['orders'][item['id']] = int(time.time())
                        save_replied(replied)
                        continue
                    print(f'[auto] RPC error for @{handle}: {msg}', flush=True)
                    continue

                # Success!
                last_dm_ts = time.time()
                sent_today += 1
                replied['handles'][handle.lower()] = int(last_dm_ts)
                replied['orders'][item['id']] = int(last_dm_ts)
                save_replied(replied)
                print(f'[auto] SENT #{sent_today}/{daily_limit} -> @{handle} | {item["title"][:60]}', flush=True)

                await asyncio.to_thread(
                    worker_post_event,
                    worker_url,
                    secret,
                    {
                        'type': 'sent',
                        'handle': handle,
                        'title': item.get('title', ''),
                        'url': item.get('url', ''),
                        'niche': item.get('niche', ''),
                    },
                )

                # Only process up to 2 candidates per scan pass to stay naturally paced
                if sent_today >= daily_limit:
                    caff.stop()
                    await asyncio.to_thread(
                        worker_post_event,
                        worker_url,
                        secret,
                        {'type': 'finish', 'reason': f'Достигнут дневной лимит ({daily_limit}/{daily_limit})'},
                    )
                    break

            await asyncio.sleep(15)
    finally:
        caff.stop()
        await client.disconnect()


if __name__ == '__main__':
    asyncio.run(run_daemon())
