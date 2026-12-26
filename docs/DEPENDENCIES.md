# Компоненты сборки

| Компонент | Назначение | Источник |
| --- | --- | --- |
| Node.js | Локальный сервер | [Node.js](https://nodejs.org/) |
| playwright-core | Управление браузерами Chromium | [Playwright](https://github.com/microsoft/playwright) |
| FFmpeg и ffprobe | Дорожки, субтитры, преобразование | [FFmpeg](https://ffmpeg.org/) |
| .NET Framework | Окно управления и выбор файлов | [Microsoft](https://dotnet.microsoft.com/download/dotnet-framework) |
| Radmin VPN | Подключение через виртуальную сеть | [Radmin VPN](https://www.radmin-vpn.com/) |
| Tailscale | Публичная ссылка Funnel | [Tailscale](https://tailscale.com/download/windows) |

Скрипт сборки не загружает браузеры, сетевые клиенты и кодеки. Сетевые клиенты устанавливают отдельно по мере необходимости. Условия и сведения о фактических версиях в готовом комплекте находятся в runtime/Node-LICENSE.txt, runtime/FFmpeg-LICENSE.txt, runtime/FFmpeg-README.txt и runtime/node_modules/playwright-core. При замене компонентов обновите сведения о версиях, исходном коде и лицензиях. Собственный код NOCTRA распространяется по [GNU GPL v3.0](../LICENSE). Сторонние компоненты сохраняют свои лицензии.
