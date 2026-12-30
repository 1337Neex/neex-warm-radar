#!/usr/bin/env python3
"""
Одноразовая настройка ночного автоотклика (Telethon) для NEEX Radar.
Спрашивает api_id, api_hash, номер телефона и код входа из Telegram,
сохраняет секреты строго локально (~/.config/neex-warm-radar/env, chmod 600)
и включает фоновый LaunchAgent ru.neex.auto-responder.
"""
import asyncio
import os
import subprocess
from pathlib import Path

from telethon import TelegramClient

CONFIG_DIR = Path.home() / '.config' / 'neex-warm-radar'
ENV_FILE = CONFIG_DIR / 'env'
SESSION_BASE = CONFIG_DIR / 'userbot'
PLIST_PATH = Path.home() / 'Library' / 'LaunchAgents' / 'ru.neex.auto-responder.plist'
SCRIPT_DIR = Path(__file__).resolve().parent


def read_env() -> dict:
    env = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding='utf-8').splitlines():
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def write_env(env: dict):
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    lines = [f'{k}={v}' for k, v in env.items()]
    ENV_FILE.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    os.chmod(ENV_FILE, 0o600)


def install_launch_agent():
    venv_py = str(CONFIG_DIR / 'venv' / 'bin' / 'python')
    script = str(SCRIPT_DIR / 'auto_responder.py')
    log_out = str(CONFIG_DIR / 'auto.log')
    log_err = str(CONFIG_DIR / 'auto.err.log')

    plist = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>ru.neex.auto-responder</string>
  <key>ProgramArguments</key>
  <array>
    <string>{venv_py}</string>
    <string>{script}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>{log_out}</string>
  <key>StandardErrorPath</key>
  <string>{log_err}</string>
</dict>
</plist>
"""
    PLIST_PATH.parent.mkdir(parents=True, exist_ok=True)
    PLIST_PATH.write_text(plist, encoding='utf-8')
    subprocess.run(['launchctl', 'unload', str(PLIST_PATH)], stderr=subprocess.DEVNULL)
    subprocess.run(['launchctl', 'load', str(PLIST_PATH)], check=True)


async def main():
    print('\n=== NEEX Radar · Настройка автоотклика (1 раз) ===\n')
    print('1) Открой https://my.telegram.org в браузере (войди тем аккаунтом, с которого будешь откликаться).')
    print('2) Зайди в "API development tools" → создай приложение (любое название) → скопируй App api_id и App api_hash.\n')

    env = read_env()
    cur_id = env.get('TG_API_ID', '')
    cur_hash = env.get('TG_API_HASH', '')

    api_id_str = input(f'Вставь api_id{f" [{cur_id}]" if cur_id else ""}: ').strip() or cur_id
    api_hash = input(f'Вставь api_hash{f" [сохранён]" if cur_hash else ""}: ').strip() or cur_hash

    if not api_id_str.isdigit() or len(api_hash) < 16:
        print('\nОшибка: проверь api_id (только цифры) и api_hash (32 символа).')
        return

    env['TG_API_ID'] = api_id_str
    env['TG_API_HASH'] = api_hash
    env.setdefault('RADAR_WORKER_URL', 'https://neex-warm-radar.neex-team-service.workers.dev')
    write_env(env)

    print('\nПодключаемся к Telegram (сейчас придёт код входа в приложение Telegram)...\n')
    client = TelegramClient(str(SESSION_BASE), int(api_id_str), api_hash)
    await client.start()
    me = await client.get_me()
    await client.disconnect()

    for p in CONFIG_DIR.glob('userbot.session*'):
        try:
            os.chmod(p, 0o600)
        except Exception:
            pass

    install_launch_agent()
    print(f'\n✅ Готово! Вошли как @{me.username or me.id} ({me.first_name}).')
    print('✅ Фоновый демон ru.neex.auto-responder запущен на Маке.')
    print('👉 Теперь открывай @NLParserOrderbot → жми «🚀 Автоотклик» (или /auto) → выбирай часы!\n')


if __name__ == '__main__':
    asyncio.run(main())
