# Vade Launcher

Локальна панель адміністратора та мережеві агенти для ігрового клубу:
**адмін-панель на головному ПК + агент `VadeAgent.exe` (Windows-служба) на ігрових ПК та дисплей-стіках**.

* **Інтерактивна карта клубу**: стан ПК (`вільний / зайнятий / заброньовано / обслуговування / помилка / сон / offline`), редактор карти залу й публікація на сайт (`MapPublisher`).
* **TV-кіоск і сцени (`@vade/kiosk` + `TvServer :7425`)**: єдиний кіоск для LAN та сайту (`/tv?screen=<id>`), 8 сцен (`map_promo`, `map_only`, `promo_full`, `prices`, `stream`, `announcement`, `night`, `tournament`), розклад сцен за часом/днями, **увесь контент можна адресувати окремим телевізорам** (банери, сцени, розклад, рядок, QR, ефекти, ціни), сезонні ефекти, бігучий рядок, відео-банери, медіатека в Cloudflare R2 (`/api/media`), Wi-Fi QR-картки лише в LAN, екстрене оголошення та турнірні сітки.
* **Контент сайту («Сайт клубу» → «Контент»)**: керування годинами, винятками, цінами, `promoBar`, стрімом, іграми, відгуками, FAQ із версіонуванням і відкатом у Cloudflare D1 (`/api/site-content`).
* **Дисплей-агент (`role: 'display'`)**: запуск Edge/Chrome `--kiosk` із вочдогом у сесії користувача та живлення TV через `cec-client` (HDMI-CEC) або fallback монітора.
* **Рушій правил автоматизації**: `ClubEventBus`, `ActionRegistry`, `RulesEngine` (`rules.json`, `dryRun`, `cooldownMin`, ліміт 20 дій/хв, глобальний вимикач у шапці) та 5 вбудованих правил.
* **Матриця ігор Steam, діагностика, Broadcast/Deploy, PIN-ролі, ZIP-бекап, автооновлення та i18n (`uk/pl/en`)**.

Документація: [архітектура](docs/ARCHITECTURE.md) · [протокол обміну](docs/PROTOCOL.md) · [інтеграція з сайтом (D1 + R2)](docs/SITE_INTEGRATION.md) · [чекліст деплою](docs/DEPLOY_CHECKLIST.md) · [тестування RC 0.7.0](TEST-0.7.0.md) · [CHANGELOG](CHANGELOG.md).

## Структура

```text
packages/protocol   спільні типи, схеми, розклад сцен і правил, санітайзери, криптографія
packages/kiosk      єдиний TV-кіоск (LAN + експорт у VADE_Cyber_Club/vade/tv.*)
apps/agent          агент (gaming і display) → VadeAgent.exe + служба WinSW + install.cmd
apps/admin          адмін-панель (Electron + React + Vite)
.github/workflows   CI/CD збірка інсталятора, пакета агента та draft pre-release у GitHub
```

## Потрібно

* Windows 10/11, [Node.js](https://nodejs.org) **26+** (потрібен `node --build-sea` для збірки `VadeAgent.exe`).
* `npm install`: встановлює залежності та завантажує Electron.

## Команди

| Команда | Що робить |
|---|---|
| `npm run dev` | адмінка в режимі розробки (гаряче перезавантаження UI) |
| `npm run agent:dev` | фейковий **dry-run** агент (`--port 7421 --data .dev/pc-1 [--role display --screen lobby]`) |
| `npm run typecheck` | перевірка типів у `packages/*` і `apps/*` |
| `npm test` | збірка `@vade/kiosk` і повний прогін тестів Vitest |
| `npm run build:agent` | `apps/agent/dist/package/`: `VadeAgent.exe`, служба (WinSW), `install.cmd` / `install.ps1` |
| `npm run build` / `npm run dist` | повна збірка та інсталятор `apps/admin/release/VadeLauncher-Setup-<версія>.exe` |
| `npm run schemas:generate` | генерація валідаторів/схем у `VADE_Cyber_Club/functions/_lib/*-schema.js` |
| `npm run kiosk:export` | експорт зібраного `@vade/kiosk` у `VADE_Cyber_Club/vade/tv.{html,js,css}` |

Локальний dev-стенд (кілька ПК + сайт): запустіть `npx wrangler pages dev --port 8788` у `VADE_Cyber_Club`, кілька процесів `npm run agent:dev -- --port 7421 --data .dev/pc-1` та `npm run dev`.

## Розгортання в клубі

1. **Головний ПК.** Встановіть `VadeLauncher-Setup-*.exe` (або `npm run build:admin && npm start`).
   При першому запуску створюються `pcs.json` зі списком клубу та випадковий ключ клубу.
   Увімкніть «Запускати разом з Windows»: нічний WoL працює, лише поки адмінка запущена (вона живе в треї).
2. **Пакет агента.** «Налаштування → Експортувати пакет агента» на флешку чи в мережеву папку.
   Пакет містить ключ клубу, тож після встановлення його не варто залишати на ігрових ПК.
3. **Кожен ігровий ПК.** Запустіть `install.cmd` (попросить права адміністратора). Інсталятор:
   * ставить службу `VadeAgent` (LocalSystem, автозапуск, перезапуск при збої);
   * налаштовує живлення: `powercfg /hibernate on`, `RTCWAKE 1`, `CONSOLELOCK 0` і політику
     `HKLM\SOFTWARE\Policies\Microsoft\Power\PowerSettings\0e796bdb-100d-47d6-a2d5-f7d2daa51f51` `ACSettingIndex` / `DCSettingIndex` = 0
     (без пароля після сну, щоб SENET показував клієнтський екран; політика сильніша за схему живлення). Служба повторює все це при кожному старті;
   * вмикає Wake-on-LAN на мережевій карті, відкриває TCP 7420 у брандмауері;
   * видаляє застарілу планову задачу «Club Night», якщо вона лишилася від старих скриптів.
4. **Вхід SteamCMD.** Виберіть ПК → «Вхід SteamCMD» → пароль (+ код Steam Guard). Це робиться один раз на кожен ПК:
   кешований вхід SteamCMD належить обліковому запису служби (SYSTEM). Пароль ніде не зберігається.
5. **Перевірка.** Кнопка ▶ «Обслуговування зараз» на одному ПК — це тестовий запуск без вимкнення. Хід видно в живому лозі (подвійний клік по картці).
6. **Детектор і SENET.** Сядьте за ПК із SENET на екрані входу, відкрийте живий лог цього ПК і натисніть «Це екран входу SENET». Детектор
   запам'ятає процес і заголовок вікна. Якщо SENET має білий список процесів, дозвольте `powershell.exe` і `conhost.exe`: через них працює
   репортер активності в сесії гравця.
7. **Сайт (необов'язково).** Розгорніть приймач з [docs/SITE_INTEGRATION.md](docs/SITE_INTEGRATION.md), впишіть URL і токен
   у розділі «Сайт клубу» → «Підключення», натисніть «Тест підключення» й увімкніть синхронізацію.

Видалення агента: `C:\Program Files\VadeAgent\uninstall.cmd` (`-Purge` — разом із логами та ключем).

## Що відбувається вночі (ПК №N)

```
слот = старт + (N − 1) × крок
слот − 2 хв   адмінка шле Wake-on-LAN, якщо ПК не на зв'язку (повтор кожні 2 хв до слот + 10 хв)
слот − 2 хв   задача Windows WakeToRun будить ПК зі сну / гібернації сама (навіть без адмінки)
слот          агент запускає завдання сам (якщо ПК запізнився — до 30 хв після слоту)
              якщо за ПК гравець — «Skipped: PC is occupied by a player», Steam не чіпається; повтор до 30 хв після слоту
              закрити Steam → TEMP → логіни → кеш → [userdata] → Майстерня → SteamCMD → дія після (30–60 с)
```

## Важливо знати

* **Smart App Control (Windows 11).** На ПК, де він увімкнений, Windows може блокувати непідписані `.exe`.
  `npm run dist` враховує це під час збірки (uninstaller витягується без запуску проміжного exe, див. `apps/admin/scripts/dist.mjs`),
  тож інсталятор збирається і на ПК з SAC. Запуск самої програми SAC вирішує окремо на кожному ПК: на ПК розробки її заблоковано
  (там працює `npm start`), на адмінському ПК клубу інсталятор запускається.
  Для продакшну варто підписати `Vade Launcher.exe`, `VadeAgent.exe` і `VadeAgentService.exe` сертифікатом:
  збірка вже це вміє, потрібні лише секрети (див. [«Підпис коду»](#підпис-коду)).
  Інсталятор агента попереджає, якщо SAC увімкнений.
* **Оновлення агента по мережі** працює для агентів, починаючи з 0.3. Агенти 0.1–0.2 вперше оновлюються через `install.cmd`.
  Коли адмінка вперше роздає оновлення, Windows може спитати дозвіл брандмауера для Vade Launcher — дозвольте для приватної мережі.
* **Режим «Чергою»** вимагає, щоб адмінка працювала вночі (агенти в цьому режимі самі не стартують). Режим «Кроком» працює й без неї.
* **Sleeping** адмінка показує, коли агент сам повідомив про сон/гібернацію перед відключенням. Після перезапуску адмінки такий ПК показується як Offline.
* **Wake-on-LAN** зі стану «вимкнено» залежить від BIOS (ErP/Deep Sleep має бути вимкнено). Зі сну й гібернації ПК також прокидається таймером RTC.

## Підпис коду

Непідписані `.exe` Windows SmartScreen і Smart App Control можуть блокувати або показувати «Невідомий видавець».
Підпис уже підготовлено в збірці, але він **вимкнений, доки не задані секрети**: без них усе збирається як раніше, без підпису.

Коли підпис увімкнено, `npm run dist` (electron-builder) підписує:
`Vade Launcher.exe`, `resources\agent\VadeAgent.exe`, `resources\agent\VadeAgentService.exe` (служба WinSW),
деінсталятор і сам `VadeLauncher-Setup-<версія>.exe`. Пакет агента, який експортує адмінка («Налаштування → Експортувати пакет агента»),
береться саме з `resources\agent`, тож він теж підписаний. Після підпису `agent-version.json` перераховується,
щоб оновлення агента по мережі перевіряло sha256 уже підписаного `VadeAgent.exe`.
Логіка — у `apps/admin/scripts/signing.mjs`, налаштування signtool — у `apps/admin/electron-builder.yml`.
`VadeAgent.exe` — це `node.exe` із вшитим агентом: збірка агента прибирає з нього недійсний після вшивання підпис Node.js
(`apps/agent/scripts/peSignature.mjs`), інакше signtool відмовляється його підписувати (`0x800700C1`).

**Що потрібно від власника (одне з двох):**

1. **Сертифікат підпису коду (OV або EV) у вигляді `.pfx` з паролем.** Зверніть увагу: публічні центри сертифікації
   з 2023 року видають ключі для підпису коду лише на апаратному токені або в хмарному HSM, тож `.pfx`-файл можна отримати не завжди.
   Підпис ключем, що є лише на USB-токені, ця збірка зараз не підтримує — тоді оберіть варіант 2.
2. **Акаунт Azure Trusted Signing** (зручніше для GitHub Actions; перевірте, чи сервіс доступний для вашої країни й організації):
   акаунт Trusted Signing → пройдена перевірка особи/організації → профіль сертифіката (Public Trust) →
   реєстрація застосунку в Microsoft Entra ID (client secret) з роллю «Trusted Signing Certificate Profile Signer» на цьому акаунті.
   У порталі й документації Microsoft сервіс може називатися **Artifact Signing** (раніше — Trusted Signing); це той самий сервіс,
   назви ролей теж можуть відрізнятися відповідно.

**Секрети GitHub** (репозиторій → Settings → Secrets and variables → Actions → New repository secret). Додайте набір лише для одного варіанта:

| Секрет | Варіант | Що вписати |
|---|---|---|
| `WIN_CSC_LINK` | `.pfx` | вміст `.pfx` у base64: `[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.pfx'))` |
| `WIN_CSC_KEY_PASSWORD` | `.pfx` | пароль до `.pfx` (обов'язковий: `.pfx` без пароля не підтримується, збірка зупиниться) |
| `AZURE_TENANT_ID` | Azure | Directory (tenant) ID реєстрації застосунку |
| `AZURE_CLIENT_ID` | Azure | Application (client) ID |
| `AZURE_CLIENT_SECRET` | Azure | client secret цієї реєстрації |
| `AZURE_SIGNING_ENDPOINT` | Azure | endpoint акаунта Trusted Signing (з його сторінки в порталі Azure, залежить від регіону) |
| `AZURE_SIGNING_ACCOUNT` | Azure | назва акаунта Trusted Signing |
| `AZURE_SIGNING_CERT_PROFILE` | Azure | назва профілю сертифіката |
| `AZURE_SIGNING_PUBLISHER_NAME` | Azure | точне ім'я (CN) з сертифіката — назва організації/особи після перевірки |

**Що відбувається в `.github/workflows/release.yml`:**

* **Секретів немає** → крок «Code signing mode» додає попередження `Code signing is not configured … UNSIGNED`,
  реліз збирається й публікується без підпису, як раніше.
  Якщо задано змінну `REQUIRE_CODE_SIGNING` = `true` (див. нижче), реліз без секретів не збирається: крок завершується помилкою.
* **Секрети задані частково** (наприклад, лише частина `AZURE_*`, `WIN_CSC_LINK` без пароля або пароль без `WIN_CSC_LINK`) → збірка зупиняється на цьому ж кроці
  з переліком відсутніх **назв** секретів. Значення секретів ніде не друкуються.
* **Секрети задані** → electron-builder підписує файли (будь-яка помилка підпису зупиняє збірку), а крок «Verify signatures»
  перевіряє, що `Vade Launcher.exe`, `VadeAgent.exe`, `VadeAgentService.exe` та інсталятор мають дійсний підпис
  (для Azure — ще й що CN сертифіката збігається з `AZURE_SIGNING_PUBLISHER_NAME`). Лише потім створюється реліз.
* Якщо задані обидва набори, використовується Azure.

**Важливо для автооновлення.** Підписаний реліз запам'ятовує видавця (у `app-update.yml`), і встановлена адмінка
приймає оновлення лише з підписом того самого видавця. Тому після першого підписаного релізу **всі наступні теж мають бути підписані**
сертифікатом з тим самим ім'ям видавця. Інакше (реліз без секретів, інший CN) автооновлення відмовиться ставити нову версію
і її доведеться встановити вручну. Перехід з непідписаних версій (≤ 0.6) на підписану відбувається звичайним автооновленням.

Щоб випадково не випустити непідписаний реліз, після першого підписаного релізу додайте **змінну** (не секрет) репозиторію
`REQUIRE_CODE_SIGNING` зі значенням `true`: Settings → Secrets and variables → Actions → вкладка **Variables** → New repository variable.
Тоді за відсутності секретів крок «Code signing mode» завершиться помилкою `::error::` замість попередження, і реліз не буде створено.
Локально те саме: `$env:REQUIRE_CODE_SIGNING = 'true'` перед `npm run dist`.

**Локальний підпис.** Задайте ті самі змінні середовища в PowerShell перед `npm run dist`, наприклад `$env:WIN_CSC_LINK = 'C:\шлях\cert.pfx'`
(шлях теж підходить) і `$env:WIN_CSC_KEY_PASSWORD`. Без них `npm run dist` збирає непідписаний інсталятор.

**Як перевірити підписану збірку.** `signtool.exe` входить до Windows SDK:

```
signtool verify /pa /v VadeLauncher-Setup-<версія>.exe
signtool verify /pa "%LOCALAPPDATA%\Programs\Vade Launcher\Vade Launcher.exe"
signtool verify /pa "%LOCALAPPDATA%\Programs\Vade Launcher\resources\agent\VadeAgent.exe"
signtool verify /pa "%LOCALAPPDATA%\Programs\Vade Launcher\resources\agent\VadeAgentService.exe"
```

(шляхи — для типової теки встановлення адмінки). Очікується `Successfully verified`. Без SDK: PowerShell `Get-AuthenticodeSignature <файл>` → `Status: Valid`
(або «Властивості файлу → Цифрові підписи»). На ігровому ПК так само перевірте `C:\Program Files\VadeAgent\VadeAgent.exe`.

## Подальші кроки (відкладено після 0.7.0)

* Сповіщення (Telegram / Discord) та шифрування локальних секретів через `safeStorage`, ранковий звіт.
* Розклад по зонах/днях тижня, панель власника (`OWNER_TOKEN`), черга пропозицій та LLM-помічник.
* Інтеграція з SENET API, якщо клуб відкриє до нього доступ.
