# Vade Launcher — завдання 01–30

Джерело вимог — документ «Vade Launcher — аудит і план». Статуси: `не почато` · `в роботі` · `готово` · `заблоковано`.
Репозиторії: **launcher** = `SRXPAN/Vade_launcher`, **site** = `SRXPAN/VADE_Cyber_Club`.

## Вихідний стан (2026-12-04)

- **launcher** — `main` на `0301101` (= `origin/main`). Node 26.13.1, npm 11.20.0.
  - `npm install` — без помилок (npm лише попереджає про незапущені install-скрипти `electron-winstaller`, `esbuild`).
  - `npm run typecheck` — зелений (protocol, agent, admin).
  - `npm test` — зелений: 21 файл, 177 тестів (vitest 5.1.1; запускати з PowerShell).
- **site** — продакшн `main` на `fad3f4b` (= `origin/main`), тестів на ньому немає.
  - Локальна гілка `security/hardening` на `d3615ea`: +10 комітів від `main`, 46 файлів (з них 19 у `functions/` і `vade/`). **На GitHub не запушена.**
  - На ній `node --test tests/` — зелений: 38 тестів.
- **Живий сайт** (перевірено 2026-12-04, дивились лише лічильники й ключі, без вмісту):
  - `GET /api/status` — 22 ПК від Vade Launcher; ключі `id, name, zone, pos, state, since`.
  - `GET /api/tv-config` — конфіг за замовчуванням: 0 банерів, 0 QR-карток, `updatedAt: 0`, але з `localServerEnabled` / `localServerPort`. Отже TV на сайт ще не публікували, і пароль Wi-Fi поки не витік.
- **Інструменти**: GitHub CLI `gh` не встановлений; `wrangler` — через `npx`.

## Чекліст

| № | Завдання | Статус | Гілка / PR | Примітки |
| --- | --- | --- | --- | --- |
| 01 | Розвідка і чекліст | `готово` | `feat/01-recon`, launcher #1 | Код не змінювався, лише цей файл |
| 02 | Wi-Fi лише в LAN | `готово` | `feat/02-wifi-lan-only`, launcher #2, site #5 | Wi-Fi-картки, картки «лише в залі» і `localServer*` не йдуть на сайт ні з лаунчера, ні через `GET` (включно зі старими записами в D1). Лишилось окремим завданням: `IPC.tvConfigGet` не вимагає ролі «Власник», тож оператор бачить `qrText` з паролем у лаунчері (лише локально) |
| 03 | Одна карта залу | `готово` | `feat/02-wifi-lan-only`: launcher #4, site #7 (03 + правки рецензії) | `MapLayout` і санітайзер у `@vade/protocol` (локально до `80×64`, на сайт — `64×64`, `500` ПК; ширша карта стискається або публікація відмовляє з `map_too_large`), `MapPublisher` (debounce 5 с, автоповтор, аудит кожної спроби), `/api/map-layout` (D1 `map_layout`, `max-age=60`, ліміт 256 КБ, лише геометрія й номери столів) і `vade/club-map.js` із fallback на `SLOTS` |
| 04 | Автопублікація TV | `готово` | `feat/04-tv-autopublish` (launcher) | `autoPublish` (`true` за замовч., debounce 3 с, backoff 30 с → 2 хв → 10 хв), `TvPublisher.checkRemote()` (кожні 5 хв + при відкритті `TvView`/`SiteView`) та аудит `tv.publish` для кожної публікації (Р9 закрито) |
| 05 | Надійний TV-сервер | `готово` | `feat/05-tv-server-reliable` (launcher) | Автоповтор 5 с → 30 с → 2 хв (далі що 2 хв) зі скиданням при старті, `tv:server-restart` (кнопка + аудит `tv.server_restart`), кільцевий лог на 200 подій у `TvView` (Р8 закрито) |
| 06 | Один кіоск і одна схема | `готово` | `feat/06-unified-kiosk-schema` (launcher #5), `feat/06-site-generated-kiosk` (site #21) | Спільний `@vade/kiosk` (`vade/tv.{html,js,css}` через `kiosk:export`), згенеровані схеми `functions/_lib/*-schema.js` (Р2, Р3 закрито) |
| 07 | `/api/site-content` | `готово` | `release/0.7.0` (site `feat/06-unified-kiosk-schema-v2`) | D1 `site_content` (ліміт 64 КБ, 30 версій), `GET/POST /api/site-content`, `versions`, `rollback`, `content.default.json` |
| 08 | Нові блоки сайту | `готово` | `release/0.7.0` (site `feat/08-site-new-blocks-v2`) | `promoBar` (таймзона Warsaw, UTM, `promo_click`), винятки годин роботи, ціни, `liveStream.autoOffAt` |
| 09 | Модель контенту в лаунчері | `готово` | `release/0.7.0` (launcher `feat/09-site-content-model-v2`) | `SiteContent` модель і санітайзер у `@vade/protocol`, `SiteContentStore`, `SiteContentPublisher`, бекап, вимога первинного pull |
| 10 | Вкладка «Контент» | `готово` | `release/0.7.0` (launcher `feat/10-site-content-ui-v2`) | Вкладка «Сайт → Контент» лише «Власник», 4 мови, `SaveBar`, відкат, перегляд, вирівняно з `SiteContentPreview` |
| 11 | Медіатека R2 | `готово` | `release/0.7.0` (launcher + site `feat/11-media-r2-v2`) | R2 `MEDIA`: `/api/media`, `/media/<key>` (`immutable`), WebP/JPG/PNG ≤ 2 МБ, MP4/WebM ≤ 30 МБ, пагінація > 1000, захист використовуваних файлів |
| 12 | Реєстр екранів | `готово` | `release/0.7.0` (launcher + site `feat/12-screens-registry-v2`) | `?screen=<id>`, LAN SSE `hello`/`reload`/`identify`, `POST/GET /api/tv-heartbeat`, публічно лише `{id, sceneId}` без назв екранів |
| 13 | Сцени | `готово` | `release/0.7.0` (з правками рецензії 13) | 7 модульних сцен (`schemaVersion: 3`), Twitch на LAN показує заглушку (YouTube працює), приватна фільтрація сцен |
| 14 | Розклад і дати банерів | `готово` | `release/0.7.0` | `startAt`/`endAt`/`days`/`timeFrom`/`timeTo`, `resolveScreenState` (Warsaw DST, північ), редактор розкладу, фільтр прострочених |
| 15 | Візуальні доповнення TV | `готово` | `release/0.7.0` | `seasonalTheme` (сніг/гелловін, prefers-reduced-motion), фокус/зум, великі лічильники, бігучий рядок, відео-банери, UTM на QR |
| 16 | Екстрене оголошення | `готово` | `release/0.7.0` | «Оголошення» 1/3 мови 1–30 хв, шаблони, `diag.notify` (з підтвердженням на зайнятих), LAN SSE + `/api/tv-config` |
| 17 | Стан reserved і турніри | `готово` | `release/0.7.0` | `reserved` («заброньовано з HH:MM», `ERR_RESERVED`, без витоку нотаток), `TournamentManager`, сітки 4/8/16 + таблиця, сцена `tournament` |
| 18 | Дисплей-агент | `готово` | `release/0.7.0` | `role: 'display'`, `display.{open,reload,power,status}`, вочдог `--kiosk` у сесії користувача, `cec-client` / fallback монітора |
| 19 | Сповіщення | `не почато` | — | Відкладено після 0.7.0; Telegram-бот або Discord-вебхук — від власника; Р6 |
| 20 | Ранковий звіт | `не почато` | — | Відкладено після 0.7.0 |
| 21 | Розклад по зонах | `не почато` | — | Відкладено після 0.7.0 |
| 22 | Підпис коду | `готово` | `feat/22-code-signing` / `release/0.7.0` | Підтримка `.pfx` і Azure Trusted Signing, перевірка підпису в CI, Node 26 + `draft` у `release.yml` (Р7 закрито); без секретів збірка непідписана |
| 23 | Панель власника | `не почато` | — | Відкладено після 0.7.0; секрет `OWNER_TOKEN` — від власника |
| 24 | Шина подій і реєстр дій | `не почато` | — | Відкладено як окреме завдання (мінімальна шина й реєстр реалізовані у 25) |
| 25 | Рушій правил | `готово` | `release/0.7.0` | `ClubEventBus`, `ActionRegistry` (15 дій), `RulesStore`, `RulesEngine` (`dryRun`, `cooldownMin`, ≤ 20 дій/хв, вимикач «Зупинити агента») |
| 26 | Черга пропозицій | `не почато` | — | Відкладено після 0.7.0 |
| 27 | LLM-рядок команд | `не почато` | — | Відкладено після 0.7.0; ключ Anthropic API і модель — від власника |
| 28 | Помічник контенту | `не почато` | — | Відкладено після 0.7.0; той самий ключ, що для 27 |
| 29 | Динамічне промо й аналітика | `не почато` | — | Відкладено після 0.7.0; список акцій і GA4 |
| 30 | Фінал і реліз | `готово` | `release/0.7.0` (`v0.7.0-rc1`) | Dev-стенд E2E, оновлена документація та `DEPLOY_CHECKLIST.md`, `CHANGELOG.md`, `TEST-0.7.0.md`, версія `0.7.0` (Р5, Р7 закрито) |
| 31 | Хмарний міст | `готово` | `feat/31-cloud-relay` (launcher) | Резервний зв'язок адмінки з агентами через Cloudflare, коли LAN не працює. Worker `vade-relay` розгорнуто; випущено у 0.11.0 |
| 32 | Прайс-таблиця на TV | `готово` | `feat/32-price-table` (launcher), `feat/price-table` (site, локально) | Вигляд «Таблиця» для сцени цін і ціни за кілька годин; випущено у 0.12.0 |
| 33 | Простий вигляд «Сайту клубу» | `готово` | `feat/33-simple-site-editor` (launcher) | Сім розділів у простому вигляді; випущено у 0.13.0 |
| 34 | Простий вигляд решти вкладок | `готово` | `feat/34-simple-tabs` (launcher) | Дев’ять вкладок у простому вигляді; випущено у 0.13.0 |

## Звірка тверджень аудиту

Усі вісім тверджень підтвердились у коді. Уточнення — нижче й у розділі «Розбіжності з аудитом».

1. **Статуси ПК** — так. `apps/admin/src/main/sitePublisher.ts` будує payload через `buildSitePayload` (`packages/protocol/src/resolve.ts`): `{ updatedAt, pcs: [{ id, zone, status }] }`, без IP, MAC і назв ПК; це перевіряє `packages/protocol/test/site.test.ts`. Надсилає `POST` на налаштований `site.url` (на сайті це `/api/club-status`) після змін (за замовчуванням `debounceSec` 2 с) і як heartbeat кожні 600 с. Тип події — у заголовку `X-Vade-Event` (`change` / `heartbeat` / `test`). Інтервал heartbeat — у `X-Vade-Heartbeat`, він іде з кожним запитом. `functions/api/club-status.js` пише в D1 (`pcs`, `vade_source`), а `functions/api/status.js` віддає це публічно.
2. **TV-конфіг** — так. `TvPublisher.publish()` (`apps/admin/src/main/tvPublisher.ts`) надсилає `tvStore.getHydratedConfig()` повністю: `qrCards[].qrText`, `localServerEnabled`, `localServerPort`, картинки base64. `functions/api/tv-config.js` (на обох гілках сайту) зберігає це в D1 і на `GET` без токена віддає разом із `qrText` і `localServer*`. Тесту приватності для TV-payload немає: `site.test.ts` перевіряє лише статуси ПК.
3. **Два кіоски** — так. `renderKioskHtml()` у `apps/admin/src/main/tvServer.ts`, рядки 480–1422 (~940 рядків HTML/CSS/JS усередині рядка). На сайті — окремо `vade/tv.html`, `tv.js`, `tv.css` (плюс `club-map.js`, `qr.js`).
4. **Санітайзер TV продубльовано** — так: `packages/protocol/src/tv.ts` і `functions/api/tv-config.js`. На гілці `security/hardening` копії вже розійшлися (Р2).
5. **Дві карти** — так. `vade/club-map.js`: `SLOTS` (29 ПК на сітці 16×10) і `ZONES` (9 рамок). Слот, по якому немає даних, малюється сірим. `apps/admin/src/shared/mapLayout.ts` → `map_layout.json` (24×14; стіни, орієнтири, підписи; рамки зон редактор підтримує, але в карті за замовчуванням `zones: []`). Лаунчер віддає цю карту лише LAN-кіоску (`/api/map-layout`, SSE `layout`), на сайт не публікує.
6. **Контент сайту в `vade/config.js`** — так: `hours`, `zones` (з `rates`), `packages`, `liveStream`, `booking`, `games`, `highlights`, `reviews`, `faq`, `socials`, `links`, `gallery`, а також `galleryCsvUrl` (Google Таблиця).
7. **Макроси «Відкрити / Закрити зал»** — так: `apps/admin/src/renderer/ShiftMacroModal.tsx` (кнопки в `PcsView.tsx`, аудит `shift.open` / `shift.close`).
8. **`AlertSettings`** — так: лише пороги `diskWarnGb`, `diskCritGb`, `minRamGb`, `minRefreshRateHz`, `maxGpuTempC`, `maxSsdWearPct` і `zoneThresholds`. Каналу доставки немає.

Також звірено:
- Порт 7425 за замовчуванням.
- `TV_LIMITS`: до 8 банерів, до 4 QR-карток, 5–30 с.
- Редагування й публікація TV перевіряють роль «Власник» у main-процесі (`role.requireOwner('tv.edit')`).
- Команди `diag.notify`, `diag.screenshot`, `diag.restartLauncher` існують.
- Усі файли й символи, на які посилаються промпти 02–30, існують. Винятки — ті, що створюють самі завдання: `toPublicTvConfig`, `promoBar`, `autoOffAt`, `promo_click`.

## Розбіжності з аудитом

- **Р1. Гілка сайту `security/hardening` лише локальна.** Що вона змінює:
  - `functions/api/club-status.js`, `status.js`, `tv-config.js`, `report.js`, `_lib/pcs.js`;
  - `vade/tv.js`, `app.js`, `config.js`, `index.html`, `styles.css`, `_headers`, `sw.js`;
  - `wrangler.toml` (`[vars] LEGACY_TOKENS = "true"`);
  - увесь `agent/`.

  Що вона додає:
  - `functions/_lib/auth.js` (`ADMIN_TOKEN` або `VADE_TOKEN`, ліміт невдалих спроб входу);
  - бронювання: `functions/api/book.js`, `functions/api/admin/bookings.js`;
  - `vade/privacy.*`, `scripts/*`, тести, `.github/` (CI, CODEOWNERS, dependabot).

  Що змінюється для лаунчера:
  - Контракт збережено: `VADE_TOKEN` приймається.
  - `MAX_PCS` у `club-status.js` зменшено з 500 до 100.
  - `GET /api/status` із хибним заголовком `Authorization` тепер повертає 401/429, а не публічні дані.
  - **Інструкція гілки радить згенерувати новий `VADE_TOKEN`** (`docs/HUMAN_ACTIONS.md`, розділ 1, кроки 1 і 5). Поки токен не оновлено і в лаунчері, статуси й публікація TV отримуватимуть 401.
  - Для бронювання потрібні нові секрети: `AGENT_MASTER`, `ADMIN_TOKEN`, `BOOKING_ADMIN_TOKEN`, `TURNSTILE_SECRET_KEY`.

  Завдання для сайту, почате від `main`, конфліктуватиме з цією гілкою. Рішення — у «Потрібно від власника».
- **Р2. Санітайзери TV уже різні.**
  - `packages/protocol/src/tv.ts` приймає SVG (`data:image/svg+xml`, `/tv-assets/*.svg`) і будь-який `qrText` до 500 символів.
  - Сайт на `security/hardening` на SVG відповідає 400 `bad_image`.
  - `qrText` із небезпечною схемою (`javascript:`, `data:`…) або з `://` не на http(s) (наприклад, `steam://`) сайт там теж відхиляє з 400 `bad_qr_text`.

  - Ще там: непорожній невалідний `bgColor` → 400 `bad_color`; керівні символи з `qrText` вирізаються.

  Інтерфейс лаунчера SVG не створює (canvas перекодовує в WebP/PNG/JPEG), тож поки це не проявляється. Правила для картинок TV живуть не у двох місцях, а в шести:
  - `packages/protocol/src/tv.ts`;
  - `apps/admin/src/main/tvStore.ts:12-15`;
  - `apps/admin/src/main/backup.ts:34-35`;
  - `safeImgSrc` у LAN-кіоску (`tvServer.ts` ~969, пропускає будь-який `data:image/`);
  - `functions/api/tv-config.js`;
  - `vade/tv.js` (на `security/hardening` теж без SVG).

  Закрити у 02 (scope на обох кінцях) і в 06 (одне джерело схеми для всіх шести).
- **Р3. Формат `GET /api/status` у LAN і на сайті різний.**
  - LAN (`tvServer.ts`): `id` — число; `name` — `pc.name ?? "PC-N"` (назва ПК, якщо задана, інакше з дефісом); `pos` — `{x, y}` або `null`; `updated` — ISO-рядок; поля `since` немає.
  - Сайт: `id` — `"vade:N"`; `name` — `"PC N"` (з пробілом); `pos` — номер ПК; `updated` — Unix-секунди; є `since`.
  - Однакові на обох: `state` (`free` / `busy` / `maintenance` / `offline`) і лічильники.

  Для 06: спільний кіоск має розуміти обидва формати.
- **Р4. Ліміти карти не збігаються.**
  - `MAP_LIMITS` (зараз в `apps/admin/src/shared/mapLayout.ts:112-124`, разом із типом `MapLayout` і `sanitizeMapLayout`): колонок ≤ 80, рядків ≤ 60, ПК ≤ 400.
  - Промпт 03 задає для сайту ≤ 64, ≤ 64 і ≤ 500. Карта ширша за 64 клітинки на сайт не пройде.
  - 500 ПК — більше за `MAX_PCS = 100` у `club-status.js` на `security/hardening`.

  У 03 спершу перенести `MAP_LIMITS` у `packages/protocol`, а ліміти сайту брати звідти.
- **Р5. Застарілі згадки KV замість D1 (виправлено у 30).** Оновлено `types.ts`, `defaults.ts`, `sitePublisher.ts`, `SiteView.tsx`, `docs/ARCHITECTURE.md`, `docs/SITE_INTEGRATION.md` під D1/R2.
- **Р6. Наявні секрети не шифруються.** `safeStorage` ніде не використовується. `site.token` і `security.clubKey` лежать у `settings.json` відкритим текстом. ZIP-бекап містить увесь `settings.json` без змін: `clubKey`, `pinHash`, `site.token` (`backup.ts:124-134`). Кожен ігровий ПК теж тримає `clubKey` відкритим текстом в `agent.json`. Правило «секрети — через safeStorage» поки порушене. Залишено для завдання 19.
- **Р7. CI не збере агента (виправлено у 22/30).** У `.github/workflows/release.yml` встановлено Node 26 (`node --build-sea`), `draft: true`, `prerelease`, збірку `VadeAgent-*.zip` і `SHA256SUMS.txt`.
- **Р8. TV-сервер** не «назавжди з помилкою»: автоповтору немає, але `reconfigure()` (збереження TV-конфігу, перемикач сервера) пробує запуститись знову.
- **Р9. `AuditAction 'tv.publish'`** уже існує і пишеться лише при успішній публікації (для 04).
- **Р10. TikTok Pixel і Microsoft Clarity блокуватиме CSP.** `vade/app.js` уміє їх завантажувати, але CSP у `vade/_headers` (на обох гілках) не дозволяє `analytics.tiktok.com` і `clarity.ms`. Поки їхні ID у `config.js` порожні, це не проявляється (для 08: подія `promo_click` у TikTok).

## Ризики

- Публікація TV на сайт до деплою 02 зробить пароль Wi-Fi публічним.
- `security/hardening` запушено 2026-12-04 як базу для PR сайту, але PR у `main` для неї ще немає.
- Пуш у `main` сайту одразу деплоїть продакшн.
- Обидва репозиторії публічні: усе, що пушиться (код, тести, опис PR), видно всім. Ніяких справжніх IP, MAC і токенів у нових файлах.
- Дев-ПК у робочій мережі клубу: агент лише в dry-run, без WoL і без дій на справжніх ПК.
- `packages/protocol/src/defaults.ts` (`SEED_PCS`, підмережа) уже містить справжні LAN-адреси й MAC ігрових ПК і лежить на `origin/main`. Якщо репозиторій публічний — винести їх із коду (у налаштування або в імпорт).
- Злиття `security/hardening` зі зміною `VADE_TOKEN` обриває статуси й TV на сайті, доки токен не оновлено в лаунчері (Р1).

## Потрібно від власника

1. **`security/hardening`** злито в `main` сайту (#8). Перевірити в Cloudflare → Settings → Variables, що змінної `LEGACY_TOKENS` немає; заповнити заглушки `[NIP]`, `[EMAIL]` тощо у `vade/privacy.html` (4 мови).
2. **GitHub CLI**: `winget install GitHub.cli`, потім `gh auth login` — або відкривати PR вручну за посиланням із звіту.
3. **Після кожного завдання**: переглянути й змерджити PR, задеплоїти сайт.
4. **02**, після деплою сайту:
   - у вкладці TV натиснути «Опублікувати на сайт» (перезаписати запис у D1);
   - перевірити картки з QR, завантаженим картинкою: якщо це Wi-Fi — поставити «Лише в залі» (вміст картинки лаунчер не розпізнає);
   - змінити пароль Wi-Fi як запобіжний захід (станом на 2026-12-04 на живому сайті QR-карток не було);
   - телевізори в залі, що відкривають `/tv` із сайту, а не LAN-кіоск, картку Wi-Fi більше не покажуть.

   До деплою не натискати публікацію TV.
5. **03**, після злиття launcher #4 і site #7 та деплою сайту: у редакторі карти натиснути «Опублікувати карту» (заповнить таблицю `map_layout` у D1). Перевірити на сайті, що карта збігається з лаунчером. Якщо карта ширша за 64 клітинки, а щось стоїть правіше, лаунчер покаже «карта завелика для сайту» — пересунути або зменшити.
6. **11**: створити R2-бакет і прив'язати його до проєкту Pages як `MEDIA`.
7. **17**: доступ до SENET API, якщо він є.
8. **18**: моделі телевізорів; чи є міні-ПК і USB-CEC адаптер.
9. **19**: Telegram-бот (токен і chat id) або Discord-вебхук.
10. **22**: сертифікат підпису коду або акаунт Azure Trusted Signing.
11. **23**: секрет `OWNER_TOKEN` у Cloudflare.
12. **27–28**: ключ Anthropic API і вибір моделі.
13. **29**: список схвалених акцій із цінами; за бажанням — доступ до GA4.
14. **31**, після встановлення адмінки 0.11.0:
    - у «Налаштування → Мережа та агенти» вписати адресу мосту (Worker `vade-relay` у Cloudflare; у репозиторії її навмисно немає);
    - агенти мають один раз отримати нову версію. Або під'єднати адмін-ПК до мережі ігрових ПК і натиснути «Оновити агентів», або встановити агент із флешки на кожному ПК. Інсталятор експортувати вже після того, як вписано адресу. Далі міст працює сам;
    - якщо колись зміните ключ клубу, запустити `npm run set-room -w @vade/relay`, інакше міст не впустить клуб.

## Журнал планів

### 01 — розвідка і чекліст

- **Файли**: лише `TASKS.md` (новий). Код не змінюється.
- **Перевірки**:
  - `npm install`, `npm run typecheck`, `npm test` у launcher;
  - `node --test tests/` у site;
  - звірка 8 тверджень аудиту й символів із промптів 02–30;
  - запит до живого сайту лише за лічильниками.
- **Рецензія**: окремий субагент звіряє цей файл із кодом.
- **Гілка**: `feat/01-recon` (launcher).
- **Результат**: усі 8 тверджень аудиту підтверджені; 10 розбіжностей (Р1–Р10) прив'язані до завдань. Рецензент хибних тверджень не знайшов. Його уточнення внесено: Р1 (`VADE_TOKEN` у `HUMAN_ACTIONS.md`, повний список змін), Р2 (шість місць із правилами картинок), Р3, Р4, Р6, Р10, примітки до 02, 03 і 06, ризик із `SEED_PCS`.

### 02 — Wi-Fi лише в LAN

- **Файли (launcher)**: `packages/protocol/src/types.ts`, `packages/protocol/src/tv.ts`, `apps/admin/src/main/tvStore.ts`, `apps/admin/src/main/tvPublisher.ts`, `apps/admin/src/main/tvServer.ts`, `apps/admin/src/renderer/TvView.tsx`, `apps/admin/src/renderer/i18n/{uk,pl,en}.ts`.
- **Файли (site)**: `functions/api/tv-config.js`, `vade/tv.js`.
- **Зміни**: `TvQrScope` (`'lan' | 'public' | 'both'`), автоміграція `WIFI:` у `'lan'` в `sanitizeTvConfig`, `toPublicTvConfig(cfg)` (відкидає `'lan'`, `WIFI:` і поля `localServer*`), фільтрація карток у LAN-кіоску (`!== 'public'`) і на сайті (`!== 'lan'`), очищення й фільтрація `scope` на `POST` і `GET /api/tv-config`, перемикач «Де показувати» в `TvView.tsx` (автовибір `'lan'` у конструкторі Wi-Fi) + `uk/pl/en`.
- **Тести**: `packages/protocol/test/tv.test.ts`, `packages/protocol/test/site.test.ts`, `apps/admin/test/tv.test.ts`, `VADE_Cyber_Club/tests/api.test.mjs`, `tests/web-security.test.mjs`.
- **Гілки**: `feat/02-wifi-lan-only` (launcher поверх `feat/01-recon`, site поверх `security/hardening`). PR: launcher #2, site #5.
- **Результат першої версії** (коміти `1b81731` / `1c842e0`): launcher 181/181, site 39/39.
- **Незалежна рецензія** знайшла 11 пунктів, блокерів немає. Усі виправлено другим комітом:
  - Wi-Fi-QR, завантажений картинкою, без явного `scope` → `'lan'` за підписом (`looksLikeWifiLabel`), плюс підказка в UI;
  - `WIFI:` будь-де в `qrText`, у підписах картки й текстах банерів;
  - `scope` без урахування регістру й пробілів;
  - на сайті рішення за сирим `qrText`: старий запис із паролем, що містить `://`, теж відкидається;
  - вимкнені картки й банери не публікуються;
  - збережений `qrText` не змінюється (багаторядкові QR);
  - автоперемикання на `'lan'` при введенні `WIFI:`;
  - однакова таблиця тестових рядків у protocol і на сайті;
  - тест бекапу зі `scope`.
- **Перевірка після виправлень**:
  - launcher: `typecheck` зелений, 187/187;
  - site: 43/43, `check-xss-lint` і `check-headers` зелені;
  - ручна перевірка в `wrangler pages dev`: 17/17 і 12/12, включно зі старими рядками D1 до деплою.
- **Відомо**: `scripts/secret-scan.mjs` сканує історію всіх гілок і падає на тестових заглушках токенів із гілки 03 (виправляється там).

### 03 — Одна карта залу

- **Файли (launcher)**: `packages/protocol/src/mapLayout.ts` (перенесено з `apps/admin/src/shared/mapLayout.ts`, ліміти `64×64`, `500` ПК, `deriveMapLayoutUrl`, `toPublicMapLayout`), `packages/protocol/src/siteUrl.ts`, `packages/protocol/src/types.ts` (`'map.publish'`), `packages/protocol/src/index.ts`, `apps/admin/src/main/mapPublisher.ts` (новий, debounce 5 с, ліміт 256 КБ), `apps/admin/src/shared/api.ts`, `apps/admin/src/preload/index.ts`, `apps/admin/src/main/index.ts`, `apps/admin/src/renderer/map/ClubMap.tsx` (кнопка «Опублікувати карту» й статус), `apps/admin/src/renderer/styles.css`, `apps/admin/src/renderer/HistoryView.tsx`, `apps/admin/src/renderer/i18n/{uk,pl,en}.ts`, оновлення імпортів у `apps/admin/src/**` і `apps/admin/test/**`.
- **Файли (site)**: `functions/api/map-layout.js` (новий: GET публічний з Cache-Control 60 с, POST з `VADE_TOKEN`/`ADMIN_TOKEN`, D1 таблиця `map_layout`, санітайзер v1, ліміт 256 КБ), `vade/club-map.js` (`fetch('/api/map-layout')` з fallback на `SLOTS`/`ZONES`, динамічний рендер ПК/стін/зон/орієнтирів/підписів без inline `style=`), мінімальні гачки оновлення в `vade/app.js` і `vade/tv.js` та стилі в `vade/styles.css` і `vade/tv.css`.
- **Тести**: `packages/protocol/test/mapLayout.test.ts`, `packages/protocol/test/site.test.ts`, `apps/admin/test/mapLayout.test.ts`, `apps/admin/test/mapPublisher.test.ts`, `VADE_Cyber_Club/tests/map-layout.test.mjs` + перевірка `npx wrangler pages dev` для `/` та `/tv`.
- **Гілки**: `feat/03-map-publish` (від `feat/02-wifi-lan-only` в обох репозиторіях).
- **Результат**: `npm run typecheck` (0 помилок), `npm test` у launcher (`23/23` файлів, `192/192` тестів; 2 NTFS-junction тести в `agent.test.ts` проходять поза пісочницею), `node --test` (`44/44`) + `check-headers` / `check-xss-lint` / `secret-scan` у site, а також `npx wrangler pages dev` (`POST /api/map-layout` 200 → `GET /api/map-layout` 200 з `Cache-Control: public, max-age=60` і рендер карти з лаунчера для `/` та `/tv`). Виправлено знахідки рецензента: flex-контейнер `.map-toprow` і коректний `fit()`, серіалізація паралельних викликів `MapPublisher.publish()`, `requireOwner` при прив'язці слота у view-режимі, `AbortController` таймаут + порядок запитів у `loadRemoteLayout()`, виклик `mapPublisher.schedulePublish()` після імпорту бекапу, перевірка `club-map.js` у `web-security.test.mjs` і тести D1 `503` у `map-layout.test.mjs`.
- **Незалежна рецензія 03** (після злиття 02/03): блокер — `secret-scan` падав на тестових заглушках `admin-tok`; серйозне — ліміт `80→64` без міграції (широкі карти втрачали дані); приватність — у публічній карті були id, вільні тексти й орієнтир сервера; у тестах — схожі на справжні IP/MAC клубу; i18n, аудит автопублікацій, повтори, стан після перезапуску, перепублікація після зміни налаштувань, понад 100 ПК, гонки в `club-map.js`, форма GET.
- **Виправлено** (у `feat/02-wifi-lan-only`, PR launcher #4 / site #7):
  - launcher: локальні ліміти знову `80×64`; `PUBLIC_MAP_LIMITS` `64×64`; `toPublicMapLayout` → `{ok, layout} | {ok:false, code:'map_too_large'}` (стискає, якщо вміст вміщається, інакше нічого не надсилає); публічно лише `{id,x,y}` ПК (id 1..99999), без id у стінах/орієнтирах/підписах/зонах, без `server`, підписи з Wi-Fi/паролем відкидаються, тексти без невидимих символів (той самий набір, що на сайті), ≤ 40;
  - `MapPublisher`: коди помилок замість тексту (uk/pl/en), автоповтор 30 с → 2 хв → 10 хв, стан у `map-publish.json` (без токена), аудит кожної спроби, перепублікація після зміни адреси/токена сайту, попередження про > 100 ПК, User-Agent `VadeLauncher/<версія>`;
  - site: ті самі правила в `functions/api/map-layout.js` (спільний `functions/_lib/wifi.js`), GET завжди `{ok, updatedAt, layout|null}`, `club-map.js` без гонок і мерехтіння (`layoutReady`, головна й `/tv` чекають ≤ 1,5 с), підписи орієнтирів pl/en/uk/ru, тестові токени/IP/MAC замінено, спільна фікстура `PARITY_MAP` в обох репо.
- **Перевірка після виправлень**: launcher `typecheck` зелений, 213/213; site 56/56, `secret-scan` (з історією), `check-xss-lint`, `check-headers` зелені; `wrangler pages dev` 26/26 (шкідливий POST з IP/MAC/іменами/сервером/Wi-Fi/XSS → у GET лише геометрія; 401 без токена; 400 на `version: 2`; 413 > 256 КБ; `/`, `/tv`, `/api/status`, `/api/tv-config` працюють).
- **Лишилось**: старі українські написи в `ClubMap.tsx`, що були до 03 («Редагувати карту» тощо), — окремим дрібним завданням.

### 04 — Автопублікація TV

- **Файли (launcher)**: `packages/protocol/src/{types,defaults,tv}.ts`, `apps/admin/src/shared/api.ts`, `apps/admin/src/preload/index.ts`, `apps/admin/src/main/{tvStore,tvPublisher,index}.ts`, `apps/admin/src/renderer/{TvRemoteStatus,TvView,SiteView}.tsx`, `apps/admin/src/renderer/i18n/{uk,pl,en}.ts`.
- **Зміни**: `TvDisplayConfig.autoPublish` (за замовчуванням `true`), автопублікація після `tvConfigSave` (debounce 3 с, повтор 30 с → 2 хв → 10 хв), `TvPublisher.checkRemote()` (GET `/api/tv-config`, порівняння `updatedAt`, фонова перевірка раз на 5 хв + при відкритті `TvView` / `SiteView`), індикація стану «На сайті актуально / застаріло / недоступно» в `TvView` і `SiteView`, запис `'tv.publish'` в журнал аудиту для кожної публікації (ручної й авто), локалізація `uk/pl/en`.
- **Тести**: `packages/protocol/test/{tv,site}.test.ts`, `apps/admin/test/tv.test.ts`.
- **Гілка**: `feat/04-tv-autopublish` (від `feat/03-map-publish` у launcher).
- **Результат**: `npm run typecheck` (0 помилок), `npm test` (`23/23` файлів, `196/196` тестів; 2 NTFS-junction тести в `agent.test.ts` проходять поза пісочницею). Виправлено знахідки рецензента: збереження активного debounce-таймера в `finish()` при паралельному `schedulePublish()`, `publishEpoch` у `checkRemote()`, захист `this.stopped` у `publish()`/`checkRemote()`, `resetRemote()` при очищенні `site.url` / імпорті бекапу, спрощення `useTvRemoteStatus` та 5 нових concurrency/stop тестів.

### 05 — Надійний TV-сервер

- **Файли (launcher)**: `packages/protocol/src/types.ts`, `apps/admin/src/shared/api.ts`, `apps/admin/src/preload/index.ts`, `apps/admin/src/main/{tvServer,index}.ts`, `apps/admin/src/renderer/{TvView,HistoryView}.tsx`, `apps/admin/src/renderer/styles.css`, `apps/admin/src/renderer/i18n/{uk,pl,en}.ts`.
- **Зміни**: автоматичний повтор старту `TvServer` при помилках `listen()`/`error` (5 с → 30 с → 2 хв і далі кожні 2 хв, скидання лічильника після успішного старту або `stop()`/`restart()`), статус `retryAttempt` / `nextRetryAt` / `retryDelaySec` із зворотним відліком «повтор через N с» у `TvView`, кнопка «Перезапустити сервер» (`IPC.tvServerRestart` з `requireOwner` + аудит `tv.server_restart`), кільцевий лог `TvServer` на 200 подій (`start`, `stop`, `restart`, `error`, `retry`, `client_connect`, `client_disconnect`) з показом у `TvView`, рядки у `uk/pl/en`.
- **Тести**: `apps/admin/test/tv.test.ts` (автоповтор зі штучно зайнятим `portOverride`, відновлення та скидання лічильника, розклад 5 с → 30 с → 2 хв → 2 хв, `restart()`, скасування таймера при `stop()`, кільцевий буфер на 200 подій і SSE connect/disconnect).
- **Гілка**: `feat/05-tv-server-reliable` (від `feat/04-tv-autopublish` у launcher).
- **Результат**: `npm run typecheck` (0 помилок), `npm test` (`23/23` файлів, `200/200` тестів із урахуванням `agent.test.ts` `21/21` поза пісочницею). Виправлено знахідки рецензента: перенесено скидання `clearRetryTimer(true)`/`lastError` всередину `enqueueLifecycle` у `restart()`, вимкнено кнопку перезапуску при `localServerEnabled = false` і прибрано хибний зелений тост, очищення `retryAttempt`/`lastError` при вимкненні конфігу у таймері/в `reconfigure()`, очікування `srv.close()` перед retry при runtime-помилці, перевірка `!win.isDestroyed()`, і додаткові тести edge-case у `apps/admin/test/tv.test.ts`.

### 06 — Один кіоск і одна схема

- **Файли (launcher)**: `packages/protocol/src/{types,defaults,tv,mapLayout,index,site-tv-schema.entry,site-map-schema.entry}.ts`, `packages/kiosk/{package.json,tsconfig.json,scripts/build.mjs,src/{tv.html,tv.css,logo.svg,config.ts,i18n.ts,mapRenderer.ts,tv.ts}}`, `apps/admin/{src/main/tvServer.ts,scripts/build.mjs,scripts/dev.mjs}`, `scripts/{kiosk-export.mjs,generate-site-schemas.mjs}`, `package.json`, `packages/protocol/test/{tv,site,siteSync}.test.ts`, `apps/admin/test/tv.test.ts`.
- **Файли (site)**: `functions/_lib/{tv-schema,map-schema}.js` (згенеровані), `functions/api/{tv-config,map-layout}.js`, `vade/{tv.html,tv.js,tv.css}` (експортовані з `packages/kiosk`), `tests/api.test.mjs`.
- **Зміни**: єдиний кіоск `packages/kiosk` (HTML/CSS/TS без фреймворку, збирається esbuild у `dist/`) для LAN (SSE `/api/events` + Wi-Fi/LAN QR) і сайту (опитування 30 с + без `'unsafe-inline'`/`style=`), заміна `renderKioskHtml()` у `tvServer.ts`, `npm run kiosk:export -- <шлях до vade/>`, генератор `functions/_lib/{tv,map}-schema.js` із `packages/protocol`, `schemaVersion: 2` у `TvDisplayConfig` (сайт приймає 1 і 2), скріншоти «до»/«після» 1920×1080 у Playwright.
- **Гілки**: `feat/06-unified-kiosk-schema` (від `feat/05-tv-server-reliable` у launcher; від `feat/03-map-publish` у site).

### R (07–18, 22, 25, 30) — Release Candidate `0.7.0` (`v0.7.0-rc1`)

- **Гілка**: `release/0.7.0` від актуального `main` в обох репозиторіях (з перенесенням 13 + правки рецензії 13, 14–15, 16–17, 18, 25, 22, 30; `main` не змінено).
- **Тег і pre-release**: `v0.7.0-rc1` (`draft: true`, `prerelease: true`) із `VadeLauncher-Setup-0.7.0.exe`, `VadeAgent-0.7.0.zip`, `SHA256SUMS.txt`, `latest.yml`, `*.blockmap`.
- **Документи**: `CHANGELOG.md`, `docs/DEPLOY_CHECKLIST.md`, `TEST-0.7.0.md` (чекліст тестування 01–18, 22, 25, 30 для власника, сценарії відмов, «Не перевірено» та шаблон баг-репорту).

### 31 — Хмарний міст (резервний зв'язок через Cloudflare)

- **Навіщо**: після зміни провайдера адмін-ПК та ігрові ПК опинились у різних ізольованих мережах, але інтернет є в обох. Агенти тримають вихідне з'єднання до сервера-посередника, і адмінка користується ним лише тоді, коли пряма дорога не працює.
- **Новий Worker**: `apps/relay/{package.json,wrangler.toml,tsconfig.json,src/core.ts,src/worker.ts,src/cloudflare.d.ts}` (Durable Object `RelayRoom`, hibernation, добовий ліміт одиниць).
- **Протокол**: `packages/protocol/src/{relay.ts (новий),node.ts (новий),auth.ts,types.ts,defaults.ts,messages.ts,resolve.ts,index.ts}`.
- **Агент**: `apps/agent/src/{relay.ts (новий),server.ts,agent.ts,store.ts,sys.ts,main.ts}`, команда `wol.send`.
- **Адмінка**: `apps/admin/src/main/{relayHub.ts (новий),agentLink.ts,hub.ts,network.ts,scanner.ts,wol.ts,agentUpdater.ts,deploy.ts,store.ts,index.ts}`, `shared/{api,l10n}.ts`, `preload/index.ts`, `renderer/{SettingsView,PcCard,map/*}.tsx`, `renderer/i18n/{uk,pl,en}.ts`.
- **Тести**: `packages/protocol/test/relay.test.ts`, `apps/relay/test/core.test.ts`, `apps/agent/test/relay.test.ts`, `apps/admin/test/relay.test.ts`; `typecheck` охоплює `apps/relay`.
- **Уточнення до завдання**: `DEFAULT_RELAY_URL` порожній, бо адреса workers.dev містить назву акаунта Cloudflare, а репозиторій публічний. Адреса задається в налаштуваннях і йде агентам із конфігом або з інсталятором. Крім того, `hello` містить ім'я ПК, MAC та IP, тому вміст каналу шифрується наскрізно (AES-256-GCM, ключ каналу з ключа клубу та двох випадкових солей). Протокол усередині каналу не змінюється, Cloudflare бачить лише шифротекст.
- **Перевірено**: `typecheck` чистий, 689 тестів. E2E з розгорнутим Worker'ом (ізольований профіль, агент у dry-run, тестовий ключ): ПК, недоступний напряму, з'явився «через хмару» за лічені секунди після старту; статус, перезавантаження зі скасуванням і скріншот пройшли через міст; після появи прямої дороги адмінка повернулась у LAN за 277 с. Коли LAN працює від старту, адмінка до мосту не під'єднувалась (45 с спостереження).
- **Не перевірено наживо**: Wake-on-LAN через сусідній агент (лише unit-тести й dry-run) і робота на справжніх ігрових ПК.
- **Доступ до мосту**: Worker пускає лише кімнату клубу (секрет `RELAY_ROOMS`), чужі дістають `403` ще до Durable Object. **Відоме обмеження**: самі відмови теж рахуються в безкоштовну квоту запитів акаунта Cloudflare, тому адресу мосту краще не поширювати.

### 31 — доповнення після запуску в клубі (2026-12-31)

- 16 справжніх ігрових ПК працюють через міст. Ще один агент був на мосту, але невидимий: його MAC немає у списку ПК.
- `apps/admin/src/main/relayStrangers.ts` питає такого агента, хто він (звичайне рукостискання, без команд); `RelayStrangers.tsx` дає прив'язати його до номера або додати.
- `NetworkBanner.tsx`: «Сховати» запам'ятовується для пари мереж, банера немає, коли ПК онлайн.

### 34 — Простий вигляд решти вкладок

- Промт `docs/SIMPLE_TABS_PROMPT.md`, по одному агенту на вкладку: `renderer/simple/{Вкладка}Simple.tsx`, `{вкладка}Model.ts`, `{вкладка}Parts.tsx`, `i18n/simple/tabs/{вкладка}.ts`, `test/simpleTab{Вкладка}.test.ts`. Спільний перемикач: `viewMode.tsx`.
- Команди на ПК ідуть тими самими викликами й перевірками, що в старих вкладках; масове вимкнення суворіше (зайняті, заброньовані, невідомі та ПК у роботі не чіпаються).
- **Знайдено в старому коді, не виправлено**: у форматі «кожен з кожним» старий екран турнірів переносить переможця в наступний тур; інсталятор агента з ключем клубу зберігається без PIN; розклад не має днів тижня; у медіатеку не можна перетягнути файл.

### 33 — Простий вигляд «Сайту клубу»

- **Навіщо**: власник не розбирався у формах і помилився в ціні; просив зробити зрозуміло «як для малої дитини».
- **Як**: промт для агентів `docs/SIMPLE_EDITOR_PROMPT.md`, основа `siteContent/simple/kit.tsx`, по одному агенту на розділ. Кожен розділ: `{Розділ}Simple.tsx`, `{розділ}Model.ts`, `{розділ}.css`, `i18n/simple/{розділ}.ts`, `test/simple{Розділ}.test.ts`.
- Простий вигляд за замовчуванням, старі форми за «Детальними налаштуваннями» (спільний перемикач угорі, `viewMode.tsx`). Формат даних не змінився.
- **Знайдено**: у контенті сайту TikTok і YouTube ведуть на Telegram; три питання FAQ без відповіді.

### 32 — Прайс-таблиця на TV

- **Навіщо**: власник попросив показувати тарифи й пакети у форматі друкованого прайсу клубу: зона, рядки за днями, колонки 1/3/5 годин.
- **Дані**: `zones[].rates[].blocks: [{ h, price }]` (до 4, цілі години 2–24). Старий сайт це поле викидає, тому `keepLocalPriceBlocks` повертає його під час завантаження контенту із сайту; відкат версії сайту цього не робить.
- **Кіоск**: `packages/kiosk/src/scenes/pricesTable.ts`, опція сцени `pricesLayout: 'table'` (немає = картки). Шрифти Chakra Petch, Tektur (кирилиця) і JetBrains Mono з Google Fonts, як і решта шрифтів кіоску.
- **Сайт**: згенеровані файли оновлено в локальній гілці `feat/price-table` поверх `feat/tv-per-screen`; не запушено й не розгорнуто.

### 35 — Промо на екрані входу SENET (статус: **відкладено** власником 01.01.2027; перевірено на клубному ПК, план готовий)

**Мета.** Поки на ПК нікого немає, на екрані входу SENET крутяться наші банери: після паузи на весь екран, після руху миші — праворуч від форми входу. Після входу клієнта все зникає.

**Що перевірено (01.01.2027, \`VadeProbe\`, один монітор 1920×1080)**
- Екран входу — сесія Windows без користувача на захищеному столі \`Winlogon\`: \`LogonUI\` + \`dashboard.exe\` (topmost) + WebView2. Вхід клієнта = вхід Windows під \`SenetUser\`, вихід = Logoff.
- Вікно, запущене від SYSTEM на \`winsta0\winlogon\`, лягає поверх SENET, фокус лишається в SENET, клієнт і технік входять, вікно само зникає після входу й повертається після виходу, клік по ньому його ховає.
- Форма входу займає ліві ~22% (36–424 px), тому 26% лишають запас.
- Праворуч і внизу вікно закриває: перемикач мови \`POL\`, кнопку \`Senet ID\`, QR Telegram і логотипи спонсорів.
- Не перевірено: спливаючі вікна «Nie masz SENET ID?», вхід за кодом і за QR; стрімерський ПК з двома моніторами; відео; запуск зі служби агента (перевірено лише із задачі Task Scheduler).

**Рішення**
- \`apps/agent/native/VadeOverlay.cs\` (C# 5, збирається як \`VadeShot\`): режим наглядача (дочірній процес агента, SYSTEM) і режим вікна на \`winsta0\winlogon\`. Основа — \`VadeProbeLogon.cs\`.
- Тільки малювання картинок з диска: без браузера, мережі та вводу. Відео в першій версії немає.
- Умови показу: у сесії немає користувача, працює \`dashboard.exe\` з \`Enestech\`, стіл вводу \`Winlogon\`. Інакше вікна немає. Зависання довше 5 с — процес завершується.
- Низ екрана (смуга SENET з мовою та вимкненням) лишається відкритим. Клік по рекламі ховає її на 30 с.
- Контент: банери вкладки «TV», націлені на екран \`pc-promo\`, з публічного TV-конфігу сайту. Агент перевіряє \`?meta=1\` раз на 5 хв, зберігає лише JPEG/PNG із перевіркою сигнатури й розміру в теці, доступній тільки SYSTEM та адміністраторам. QR, Telegram і спонсорів власник кладе на самі банери.

**Кроки**
1. Детектор: сесія \`SenetUser\` = «зайнято» (зараз клієнт без дій 10 хв стає «вільним» і може спрацювати швидке очищення). Тести в \`occupancy.test.ts\`.
2. Протокол: \`PromoOverlaySettings { enabled: false, senetWidthPct: 26, attractAfterSec: 30, slideSec: 10, screenId: 'pc-promo' }\`, необов'язкові поля в \`AgentConfigPayload\` і \`AgentStatus\`, вимкнення для окремого ПК.
3. Помічник і збірка (\`scripts/build.mjs\`, SEA-ассет: доставляється кнопкою «Оновити агент»).
4. Агент: \`src/overlay/{content,controller}.ts\`, перезапуск помічника, зупинка під час обслуговування й вимкнення, dry-run нічого не запускає.
5. Адмінка: проста й детальна форми, кнопка «Створити екран ігрових ПК», стан на картці ПК, uk/pl/en, PIN + AuditAction.
6. Перевірка: \`npm run typecheck\`, \`npm test\`, один ігровий ПК на добу, потім стрімерський, далі всі.

Пробну програму \`VadeProbe*.cs\` і \`scripts/probe.mjs\` після кроку 3 видалити.

### 36 — Візуальні баги та гарніший простий вигляд (статус: **готово**, випущено в 0.14.0)

Баги, знайдені на знімках 1024 і 1600 px:
- шапка на вузькому вікні: перемикач «Простий / Детальні» ламається на два рядки;
- прев’ю TV «Ціни»: «Вільно / Зайнято / час» накривають картки;
- прев’ю сайту: старі картки цін без 3 і 5 годин, «{phone}», дні англійською, службовий підпис у PS5;
- відгуки: кнопки «Вище / Нижче» розриваються на два рядки;
- «Комп’ютери»: четверта велика кнопка сама в рядку;
- «Ігри»: службовий пакет Steam 228980 показано як відсутню гру;
- вікна перегляду сайту й ігор відкривалися вузькими (виправлено).

Покращення простого вигляду:
- «Комп’ютери»: карта залу (справжній план), смуга зайнятості, «Приспати» й «Забронювати» у вікні ПК.

### 37 — TV «Карта залу»: лічильники стовпчиком, карта на всю висоту (статус: **готово**, випущено в 0.14.2)
