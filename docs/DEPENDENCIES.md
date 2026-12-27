# Компоненты сборки

| Компонент | Назначение | Источник |
| --- | --- | --- |
| Node.js | Локальный сервер | [Node.js](https://nodejs.org/) |
| playwright-core | Управление браузерами Chromium | [Playwright](https://github.com/microsoft/playwright) |
| FFmpeg и ffprobe | Дорожки, субтитры, преобразование | [FFmpeg](https://ffmpeg.org/) |
| .NET Framework | Окно управления и выбор файлов | [Microsoft](https://dotnet.microsoft.com/download/dotnet-framework) |
| [fxTunnel CLI](https://fxtun.ru/docs/install) | Гостевой туннель с необязательным паролем NOCTRA | [Документация](https://fxtun.ru/docs/cli) |
| Radmin VPN | Подключение через виртуальную сеть | [Radmin VPN](https://www.radmin-vpn.com/) |
| Tailscale | Публичная ссылка Funnel | [Tailscale](https://tailscale.com/download/windows) |

Скрипт сборки не загружает браузеры, сетевые клиенты и кодеки. Сетевые клиенты устанавливают отдельно по мере необходимости. Условия и сведения о фактических версиях в готовом комплекте находятся в runtime/Node-LICENSE.txt, runtime/FFmpeg-LICENSE.txt, runtime/FFmpeg-README.txt и runtime/node_modules/playwright-core. При замене компонентов обновите сведения о версиях, исходном коде и лицензиях. Собственный код NOCTRA распространяется по [GNU GPL v3.0](../LICENSE). Сторонние компоненты сохраняют свои лицензии.

Проверенная сборка использует [Node.js 24.24.0](https://nodejs.org/en/blog/release/v24.24.0), [playwright-core 1.62.1](https://www.npmjs.com/package/playwright-core/v/1.62.1) и [FFmpeg 9.1 full для Windows](https://www.gyan.dev/ffmpeg/builds/). [Код FFmpeg](https://github.com/FFmpeg/FFmpeg/commit/74e4393595). Архивы Node.js и FFmpeg сверены с опубликованными SHA-256, а пакет Playwright с SHA-512 из npm. Перед новой сборкой повторите проверку для выбранных версий.
