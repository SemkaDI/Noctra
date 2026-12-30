# <img src="Source/Noctra.png" width="36" alt=""> NOCTRA

Смотрите фильмы и слушайте музыку вместе с друзьями. Пауза и перемотка общие, а озвучку и субтитры каждый выбирает для себя.

**[Скачать для Windows 10/11 x64](https://github.com/SemkaDI/Noctra/releases/latest)** · [Инструкция](README.txt) · [English guide](README.en.txt)

<p>
  <a href="docs/noctra.png"><img src="docs/noctra.png" width="49%" alt="Кинозал с чатом и выбором фильма"></a>
  <a href="docs/music.png"><img src="docs/music.png" width="49%" alt="Музыкальный зал с общей очередью треков"></a>
</p>

**[Новое в v0.13.0](CHANGELOG.md)** · В зале Radmin откройте **Настройки → Видео и сеть → Оптимизировать Radmin VPN**. Ведущий увидит, кому Noctra снизила лимит раздачи по результатам проверки связи. Режим действует до закрытия зала, его можно отключить в любой момент.

## Подключение

- **[Tailscale Funnel](https://tailscale.com/download/windows)** или **[fxTunnel](https://fxtun.ru/docs/install)** (экспериментальный) — клиент устанавливает только ведущий. Друзья открывают ссылку в браузере.
- **[Radmin VPN](https://www.radmin-vpn.com/ru/)** — все участники подключаются к одной сети Radmin VPN.

## Быстрый запуск

Ведущему нужны .NET Framework 4.8 и один из браузеров — Chrome, Edge или Firefox.

1. Распакуйте ZIP-архив из раздела **Assets** в новую папку. Запустите `Noctra.exe`, выберите браузер и нажмите **Открыть зал**.
2. Введите имя, выберите способ подключения и нажмите **Войти в зал**.
3. Нажмите **Ссылка** и отправьте приглашение друзьям. Выберите фильм или добавьте музыку.

> [!IMPORTANT]
> Адрес из строки браузера ведущего содержит ключ управления. Делитесь только приглашением.

---

[Сборка](docs/DEVELOPMENT.md) · [История изменений](CHANGELOG.md) · [Сообщить об ошибке](https://github.com/SemkaDI/Noctra/issues)

<sub>© 2026 <a href="https://github.com/SemkaDI">Semka</a> · <a href="LICENSE">GPL-3.0-only</a> · <a href="docs/DEPENDENCIES.md">Сторонние компоненты</a> · Проект создан с помощью ИИ.</sub>
