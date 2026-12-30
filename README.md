# Neex Warm Radar

Бесплатный локальный мониторинг свежих заказов из открытых Telegram-каналов (`t.me/s/...`) и бесплатных бирж (`CodeLance`, `WorkInk`) с мгновенной отправкой в Telegram.

## Файлы
- Скрипт: `radar.py`
- Секреты (только локально, `chmod 600`): `~/.config/neex-warm-radar/env` (`BOT_TOKEN`, `CHAT_ID`)
- Список TG-каналов (можно редактировать в любой момент): `~/.config/neex-warm-radar/channels.txt`
- История отправленных постов: `~/.config/neex-warm-radar/seen.json`
- Фоновый запуск каждые 3 минуты: `~/Library/LaunchAgents/ru.neex.warm-radar.plist`

## Управление
- Ручной прогон: `python3 radar.py`
- Проверка без отправки: `python3 radar.py --dry-run`
- Остановить фоновый радар: `launchctl unload ~/Library/LaunchAgents/ru.neex.warm-radar.plist`
- Включить обратно: `launchctl load ~/Library/LaunchAgents/ru.neex.warm-radar.plist`
