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
| 01 | Розвідка і чекліст | `готово` | `feat/01-recon` (launcher) | Код не змінювався, лише цей файл |
| 02 | Wi-Fi лише в LAN | `готово` | `feat/02-wifi-lan-only` (launcher + site) | Почати з нього. Санітайзер сайту відкидає `WIFI:`-картки (включно з невидимими Unicode-символами) на `POST` і `GET` та прибирає `localServer*`. `toPublicTvConfig` блокує витік на етапі `TvPublisher` |
| 03 | Одна карта залу | `готово` | `feat/03-map-publish` (launcher + site) | `MapLayout` і санітайзер у `@vade/protocol` (`64×64`, `500` ПК — Р4 закрито), `MapPublisher` (debounce 5 с), `/api/map-layout` (D1 `map_layout`, `Cache-Control: public, max-age=60`, ліміт 256 КБ) і `vade/club-map.js` із fallback на `SLOTS` |
| 04 | Автопублікація TV | `готово` | `feat/04-tv-autopublish` (launcher) | `autoPublish` (`true` за замовч., debounce 3 с, backoff 30 с → 2 хв → 10 хв), `TvPublisher.checkRemote()` (кожні 5 хв + при відкритті `TvView`/`SiteView`) та аудит `tv.publish` для кожної публікації (Р9 закрито) |
| 05 | Надійний TV-сервер | `готово` | `feat/05-tv-server-reliable` (launcher) | Автоповтор 5 с → 30 с → 2 хв (далі що 2 хв) зі скиданням при старті, `tv:server-restart` (кнопка + аудит `tv.server_restart`), кільцевий лог на 200 подій у `TvView` (Р8 закрито) |
| 06 | Один кіоск і одна схема | `готово` | `feat/06-unified-kiosk-schema` (launcher + site) | Пакет `packages/kiosk`, `tvServer.ts` без `renderKioskHtml()`, `kiosk:export`, `schemas:generate` (`tv-schema.js`, `map-schema.js`), `schemaVersion: 2` (Р2 і Р3 закрито) |
| 07 | `/api/site-content` | `готово` | `feat/06-unified-kiosk-schema` `893f418` (site) | Винесення контенту в `vade/content.default.json`, `/api/site-content` (+ `/versions`, `/rollback`), D1 30 версій, санітайзер 64 КБ, `sw.js` `vade-v12` |
| 08 | Нові блоки сайту | `готово` | `feat/08-site-new-blocks` `d5e8c8d` (site) | `hours.exceptions`, `promoBar` (`Europe/Warsaw`, UTM, `promo_click`, WCAG AA), `liveStream.autoOffAt`, ціна з нових даних, 4 мови `ui` |
| 09 | Модель контенту в лаунчері | `готово` | `feat/09-site-content-model` (launcher + site schema) | Модель `SiteContent`, `SiteContentStore`, `SiteContentPublisher`, IPC, аудит і бекап |
| 10 | Вкладка «Контент» | `готово` | `feat/10-site-content-ui` (launcher) | Вкладка «Сайт → Контент», режим Власника, 4 мови `pl/uk/en/ru` з підсвіткою порожніх, `SaveBar`, синхронізація, історія/відкат, «На TV» з датами, імпорт ігор з матриці і превʼю сайту |
| 11 | Медіатека R2 | `готово` | `feat/11-media-r2` (лаунчер + сайт) | Потрібен R2-бакет `vade-media` та біндинг `MEDIA` (власник) |
| 12 | Реєстр екранів | `готово` | `feat/12-screens-registry` (лаунчер + сайт) | `?screen=<id>`, LAN hello + `reload`/`identify`, `POST/GET /api/tv-heartbeat`, `screens[]` (`map_promo`), таблиця «Екрани» в `TvView` |
| 13 | Сцени | `готово` | `feat/13-tv-scenes` (лаунчер + сайт) | `scenes[]`, 7 модулів сцен у кіоску, `frame-src` Twitch/YouTube у `vade/_headers`, `TvView` редактор сцен |
| 14 | Розклад і дати банерів | `готово` | `feat/14-15-tv-schedules-visuals` (лаунчер + сайт) | `TvSlide` (`startAt`/`endAt`/`days`/`timeFrom`/`timeTo`), `screens[].schedule`, `resolveScreenState` (DST, північ), редактор розкладу, фільтр прострочених |
| 15 | Візуальні доповнення TV | `готово` | `feat/14-15-tv-schedules-visuals` (лаунчер + сайт) | `seasonalTheme` (canvas + FPS/reduced-motion), `focusX`/`focusY`/`zoom`, `largeCounters`, бігучий рядок, відео-банери (тривалість ролика + HTTP `Range`), `appendTvQrUtm` |
| 16 | Екстрене оголошення | `готово` | `feat/16-17-announce-reserved-tournaments` (лаунчер + сайт) | Кнопка «Оголошення», 1/3 мови, 1–30 хв, вибір екранів, шаблони, `diag.notify` (з підтвердженням для зайнятих), LAN SSE `announce` + сайт, автоповернення, аудит `tv.announce` |
| 17 | Стан reserved і турніри | `готово` | `feat/16-17-announce-reserved-tournaments` (лаунчер + сайт) | `reserved` («заброньовано з HH:MM»), захист обслуговування `ERR_RESERVED`, приватний `note` не йде на сайт; `Tournament` (сітка 4/8/16 + таблиця), сцена `tournament`, «Почати/Завершити», T-10хв `diag.notify`, бекап |
| 18 | Дисплей-агент | `готово` | `feat/18-display-agent` (launcher) | `role: 'display'`, `display.{open,reload,power,status}`, вочдог кіоску через Планувальник, `cec-client` + fallback сигналу монітора, UI в «Екрани» та макросах зміни; моделі TV, USB-CEC і міні-ПК — від власника |
| 19 | Сповіщення | `не почато` | — | Telegram-бот або Discord-вебхук — від власника; Р6 |
| 20 | Ранковий звіт | `не почато` | — | — |
| 21 | Розклад по зонах | `не почато` | — | Можна відкласти |
| 22 | Підпис коду | `не почато` | — | Сертифікат — від власника; Р7 |
| 23 | Панель власника | `не почато` | — | Секрет `OWNER_TOKEN` — від власника |
| 24 | Шина подій і реєстр дій | `не почато` | — | — |
| 25 | Рушій правил | `готово` | `feat/25-rules-engine` (launcher) | `rules.json` + `.bak`, `ClubEventBus`, `ActionRegistry` (15 дій), `RulesEngine` (`dryRun`, `cooldownMin`, ліміт 20/хв, вимикач «Зупинити агента» у шапці), 5 вбудованих правил (вимкнені), UI «Автоматизація» |
| 26 | Черга пропозицій | `не почато` | — | — |
| 27 | LLM-рядок команд | `не почато` | — | Ключ Anthropic API і модель — від власника |
| 28 | Помічник контенту | `не почато` | — | Той самий ключ, що для 27 |
| 29 | Динамічне промо й аналітика | `не почато` | — | Список схвалених акцій; опційно доступ до GA4 |
| 30 | Фінал і реліз | `готово` | `feat/30-e2e-docs-release` (лаунчер + сайт) | Dev-стенд E2E + аудит приватності, документація та `DEPLOY_CHECKLIST.md`, виправлено Р5 і Р7, версія `0.7.0`, `CHANGELOG.md`, збірка інсталятора |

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
- **Р5. Застарілі згадки KV замість D1 (виправлено у 30).** Оновлено коментарі, UI (`SiteView.tsx`), `types.ts`, `defaults.ts`, `docs/ARCHITECTURE.md` і `docs/SITE_INTEGRATION.md` під Cloudflare Pages + D1 (`DB`) + R2 (`MEDIA`).
- **Р6. Наявні секрети не шифруються.** `safeStorage` ніде не використовується. `site.token` і `security.clubKey` лежать у `settings.json` відкритим текстом. ZIP-бекап містить увесь `settings.json` без змін: `clubKey`, `pinHash`, `site.token` (`backup.ts:124-134`). Кожен ігровий ПК теж тримає `clubKey` відкритим текстом в `agent.json`. Правило «секрети — через safeStorage» поки порушене. Окремого завдання на це немає: пропоную додати в 19 (там safeStorage уже потрібен для токенів Telegram/Discord) або виділити окреме завдання.
- **Р7. CI не збере агента (виправлено у 30).** У `.github/workflows/release.yml` оновлено `node-version: 22` → `26` (підтримка `node --build-sea`) і ввімкнено `draft: true` для `softprops/action-gh-release@v2`.
- **Р8. TV-сервер** не «назавжди з помилкою»: автоповтору немає, але `reconfigure()` (збереження TV-конфігу, перемикач сервера) пробує запуститись знову.
- **Р9. `AuditAction 'tv.publish'`** уже існує і пишеться лише при успішній публікації (для 04).
- **Р10. TikTok Pixel і Microsoft Clarity блокуватиме CSP.** `vade/app.js` уміє їх завантажувати, але CSP у `vade/_headers` (на обох гілках) не дозволяє `analytics.tiktok.com` і `clarity.ms`. Поки їхні ID у `config.js` порожні, це не проявляється (для 08: подія `promo_click` у TikTok).

## Ризики

- Публікація TV на сайт до деплою 02 зробить пароль Wi-Fi публічним.
- 10 комітів `security/hardening` існують лише на одному ПК.
- Пуш у `main` сайту одразу деплоїть продакшн.
- Без `gh` PR відкриваються вручну за посиланням.
- Дев-ПК у робочій мережі клубу: агент лише в dry-run, без WoL і без дій на справжніх ПК.
- `packages/protocol/src/defaults.ts` (`SEED_PCS`, підмережа) уже містить справжні LAN-адреси й MAC ігрових ПК і лежить на `origin/main`. Якщо репозиторій публічний — винести їх із коду (у налаштування або в імпорт).
- Злиття `security/hardening` зі зміною `VADE_TOKEN` обриває статуси й TV на сайті, доки токен не оновлено в лаунчері (Р1).

## Потрібно від власника

1. **`security/hardening`** (перед 02): запушити гілку й вирішити — злити в `main` до початку робіт на сайті (рекомендую) або відгалужувати `feat/*` від неї. Під час злиття за `docs/HUMAN_ACTIONS.md` цієї гілки:
   - додати в Cloudflare нові секрети;
   - якщо `VADE_TOKEN` генерується заново — одразу вписати його в лаунчер («Інтеграція з сайтом» → токен).
2. **GitHub CLI**: `winget install GitHub.cli`, потім `gh auth login` — або відкривати PR вручну за посиланням із звіту.
3. **Після кожного завдання**: переглянути й змерджити PR, задеплоїти сайт.
4. **02**: після деплою сайту натиснути «Опублікувати на сайт» у вкладці TV (перезаписати запис у D1) і змінити пароль Wi-Fi, бо старий уже був публічним. До цього не натискати публікацію TV на старому бекенді.
5. **11**: створити R2-бакет (`npx wrangler r2 bucket create vade-media`) і прив'язати його в Cloudflare Pages (Settings → Functions → R2 bucket bindings) під змінною `MEDIA`.
6. **17**: доступ до SENET API, якщо він є.
7. **18**: моделі телевізорів, чи є USB-CEC адаптер, які міні-ПК.
8. **19**: Telegram-бот (токен і chat id) або Discord-вебхук.
9. **22**: сертифікат підпису коду або акаунт Azure Trusted Signing.
10. **23**: секрет `OWNER_TOKEN` у Cloudflare.
11. **27–28**: ключ Anthropic API і вибір моделі.
12. **29**: список схвалених акцій із цінами; за бажанням — доступ до GA4.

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
- **Гілки**: `feat/02-wifi-lan-only` (launcher від `main`, site від `security/hardening`).
- **Результат**: `typecheck` і `npm test` у launcher (21/21 файлів, 181/181 тестів), `node --test` (39/39) + `check-headers` / `check-xss-lint` / `secret-scan` у site. Коміти: `1b81731` (launcher), `1c842e0` (site).

### 03 — Одна карта залу

- **Файли (launcher)**: `packages/protocol/src/mapLayout.ts` (перенесено з `apps/admin/src/shared/mapLayout.ts`, ліміти `64×64`, `500` ПК, `deriveMapLayoutUrl`, `toPublicMapLayout`), `packages/protocol/src/siteUrl.ts`, `packages/protocol/src/types.ts` (`'map.publish'`), `packages/protocol/src/index.ts`, `apps/admin/src/main/mapPublisher.ts` (новий, debounce 5 с, ліміт 256 КБ), `apps/admin/src/shared/api.ts`, `apps/admin/src/preload/index.ts`, `apps/admin/src/main/index.ts`, `apps/admin/src/renderer/map/ClubMap.tsx` (кнопка «Опублікувати карту» й статус), `apps/admin/src/renderer/styles.css`, `apps/admin/src/renderer/HistoryView.tsx`, `apps/admin/src/renderer/i18n/{uk,pl,en}.ts`, оновлення імпортів у `apps/admin/src/**` і `apps/admin/test/**`.
- **Файли (site)**: `functions/api/map-layout.js` (новий: GET публічний з Cache-Control 60 с, POST з `VADE_TOKEN`/`ADMIN_TOKEN`, D1 таблиця `map_layout`, санітайзер v1, ліміт 256 КБ), `vade/club-map.js` (`fetch('/api/map-layout')` з fallback на `SLOTS`/`ZONES`, динамічний рендер ПК/стін/зон/орієнтирів/підписів без inline `style=`), мінімальні гачки оновлення в `vade/app.js` і `vade/tv.js` та стилі в `vade/styles.css` і `vade/tv.css`.
- **Тести**: `packages/protocol/test/mapLayout.test.ts`, `packages/protocol/test/site.test.ts`, `apps/admin/test/mapLayout.test.ts`, `apps/admin/test/mapPublisher.test.ts`, `VADE_Cyber_Club/tests/map-layout.test.mjs` + перевірка `npx wrangler pages dev` для `/` та `/tv`.
- **Гілки**: `feat/03-map-publish` (від `feat/02-wifi-lan-only` в обох репозиторіях).
- **Результат**: `npm run typecheck` (0 помилок), `npm test` у launcher (`23/23` файлів, `192/192` тестів; 2 NTFS-junction тести в `agent.test.ts` проходять поза пісочницею), `node --test` (`44/44`) + `check-headers` / `check-xss-lint` / `secret-scan` у site, а також `npx wrangler pages dev` (`POST /api/map-layout` 200 → `GET /api/map-layout` 200 з `Cache-Control: public, max-age=60` і рендер карти з лаунчера для `/` та `/tv`). Виправлено знахідки рецензента: flex-контейнер `.map-toprow` і коректний `fit()`, серіалізація паралельних викликів `MapPublisher.publish()`, `requireOwner` при прив'язці слота у view-режимі, `AbortController` таймаут + порядок запитів у `loadRemoteLayout()`, виклик `mapPublisher.schedulePublish()` після імпорту бекапу, перевірка `club-map.js` у `web-security.test.mjs` і тести D1 `503` у `map-layout.test.mjs`. Коміти: `4eb9247` (launcher), `d169100` (site).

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
- **Результат**: `npm run build:kiosk`, `npm run build:admin`, `npm run typecheck` (0 помилок по `protocol`, `kiosk`, `agent`, `admin`), `npm test` (`25/25` файлів, `210/210` тестів із урахуванням `agent.test.ts` і `siteSync.test.ts` поза пісочницею), у `VADE_Cyber_Club`: `node --test tests/*.test.mjs` (`49/49` passed), `check-headers`, `check-xss-lint` (27 файлів чисто), `wrangler pages dev` smoke-check (`/tv`, `/tv.js`, `/tv.css`, `/api/tv-config` `schemaVersion: 2`, `/api/map-layout`). Скріншоти Playwright 1920×1080 («до» vs «після») підтвердили піксельну відповідність верстки (`#tvRoot` 1920×1080, `.tv-top`, `#tvMap`, `.tv-bottom`, `#tvRight`, `#tvBanners`, `#tvQrRow` — 0 розбіжностей, 0 помилок консолі на сайті). Виправлено знахідки рецензента: збереження `schemaVersion: 2` у `TvStore.mapConfigImages()`, порядок шляхів `resolveKioskDistDir()` і синхронізація `out/kiosk` у `dev.mjs`/`build.mjs`, чистий tree-shaking `tv-schema.js` без `BROWSER_IDS`/`DEFAULT_POST_SESSION_CLEAN`, відсіювання порожніх QR-карток, автоперепідключення SSE при `EventSource.CLOSED`, таймаут/`inflight` у `pollTvConfig()` та тести `packages/kiosk/test/kiosk.test.ts`. Коміти: `1e9c90f` (launcher, плюс оновлення `TASKS.md`), `893f418` (site, містить також зміни Завдання 07).

### 07 — `/api/site-content`

- **Файли (site)**: `vade/content.default.json`, `vade/config.js`, `vade/app.js`, `vade/sw.js` (`vade-v12`, `content.default.json` у `CORE`), `functions/_lib/site-content.js`, `functions/api/{site-content,site-content/versions,site-content/rollback}.js`, `tests/site-content.test.mjs`.
- **Зміни**: винесено часто змінювані блоки (`hours` + `exceptions`, `zones`, `packages`, `liveStream` + `autoOffAt`, `booking`, `games`, `highlights`, `reviews`, `faq`, `socials`, `links`, `promoBar`) у `content.default.json`; `/api/site-content` (`GET` max-age 15, `POST` із токеном, ліміт 64 КБ, санітайзер білого списку), D1 `site_content` + `site_content_versions` (30 останніх), `versions` та `rollback`; неблокувальне накладання у `app.js` з таймаутом API 1,5 с і захистом від prototype pollution (`__proto__`, `constructor`, `prototype`).
- **Гілка / комміт (site)**: `feat/06-unified-kiosk-schema` (`893f418`).

### 08 — Нові блоки сайту

- **Файли (site)**: `vade/{app.js,config.js,index.html,styles.css}`, `tests/site-content.test.mjs`.
- **Зміни**: `hours.exceptions` перекривають тижневий графік у статусі та секції годин (із приміткою й датою `DD.MM`), `promoBar` над кнопкою бронювання (вікно `startAt`..`endAt` у `Europe/Warsaw`, 4 мови, UTM-пересилання, `promo_click` для GA4/Meta/TikTok, `aria-label`, `:focus-visible`), автоматичне приховування `liveStream` після `autoOffAt`, ціна `od X zł/h` і секція зон із динамічних даних, нові ключі `ui.hours.exceptions` і `ui.promo.{badge,label}` у 4 мовах.
- **Гілка / комміт (site)**: `feat/08-site-new-blocks` (`d5e8c8d`).
- **Результат**: `node --test tests/*.test.mjs` (`50/50`), `check-headers.mjs` і `check-xss-lint.mjs` (`28 file(s) clean`), `siteSync.test.ts` (`2/2`); жива перевірка `npx wrangler pages dev` з D1 у Chrome Headless на `360×800` і `1440×900` до/під час/після `startAt` і `endAt` (0 помилок консолі, 0 горизонтального переповнення, контраст `promoBar` `16.12:1` / бейджа `13.16:1`, перемикання `pl`/`uk`, `utm_source=ig&utm_medium=bio`, приховування `promoBar` та `liveStream` після завершення вікна).

### 09 — Модель і публікатор контенту в лаунчері

- **Файли (launcher)**: `packages/protocol/src/{types,siteContent,site-content-schema.entry,index}.ts`, `scripts/generate-site-schemas.mjs`, `apps/admin/src/main/{siteContentStore,siteContentPublisher,backup,index}.ts`, `apps/admin/src/shared/{access,api}.ts`, `apps/admin/src/preload/index.ts`, `apps/admin/src/renderer/HistoryView.tsx`, `apps/admin/src/renderer/i18n/{uk,pl,en}.ts`.
- **Файли (site)**: `functions/_lib/site-content-schema.js` (згенерований), `functions/_lib/site-content.js` (імпортує згенеровану схему без дублювання).
- **Тести**: `packages/protocol/test/{siteContent,siteSync}.test.ts`, `apps/admin/test/siteContent.test.ts`.
- **Гілка**: `feat/09-site-content-model` (від `feat/06-unified-kiosk-schema` у launcher).
- **Результат**: `npm run typecheck` — exit 0 (`protocol`, `kiosk`, `agent`, `admin`); `npm test` — 27/27 файлів, 229/229 тестів зелені (25/27 у sandbox + `agent.test.ts` та `siteSync.test.ts` поза sandbox); у `VADE_Cyber_Club` `node --test tests/*.test.mjs` (50/50), `check-headers.mjs` і `check-xss-lint.mjs` пройшли. Виконано незалежне рев'ю і виправлено всі знайдені зауваження.

### 10 — Вкладка «Сайт → Контент»

- **Файли (launcher)**: `packages/protocol/src/{warsawTime,types,tv,siteContent,index}.ts`, `apps/admin/src/shared/api.ts`, `apps/admin/src/preload/index.ts`, `apps/admin/src/main/{siteContentPublisher,index}.ts`, `apps/admin/src/renderer/{App,SiteContentView,useDraft,styles.css}`, `apps/admin/src/renderer/siteContent/{helpers,LocalizedInputs,HoursPricingEditors,PromoStreamEditors,ListsEditors,SiteContentPreview}.tsx?ts`, `apps/admin/src/renderer/i18n/{uk,pl,en}.ts`.
- **Зміни**: нова вкладка `SiteContentView` («Сайт → Контент») поруч із «Інтеграція з сайтом», доступ лише для Власника (`siteContent.unlockHint`); редактори Годин (тиждень + винятки), Цін (зони, тарифи по днях, характеристики, пакети), Акційної смужки (4 мови, `Europe/Warsaw` дати, посилання, кнопка «Відправити також на TV» з копіюванням `startAt`/`endAt` у `TvSlide`), Стріму («Ми в ефірі» з автовимкненням через N год і «Завершити»), Бронювання, Ігор (кнопка «Підтягнути з матриці ігор» для `clubAppIds`), Заліза, Відгуків, FAQ, Соцмереж і Посилань із переміщенням `↑ ↓` та видаленням; 4-мовні поля `pl / uk / en / ru` поруч із підсвіткою порожніх перекладів; `SaveBar` на базі `useEntityDraft`, «Опублікувати», статус «На сайті актуально / застаріло» (`checkRemote` + `markLocalChanged`), модалка «Історія версій» із відкатом та живе темне превʼю у стилі сайту.
- **Тести**: `packages/protocol/test/tv.test.ts` (`TvSlide` `startAt`/`endAt`), `apps/admin/test/siteContent.test.ts` (`checkRemote`, `markLocalChanged`, `resetRemote`, `resolveClubGameNames`, `mergeClubGames`, `getMissingLangs`, `isoToWarsawInput`/`warsawInputToIso`, `computeStreamAutoOffIso`, `buildPromoTvSlide`).
- **Гілка**: `feat/10-site-content-ui` (від `feat/09-site-content-model` у launcher).
- **Результат**: `npm run typecheck` — exit 0; `npm run build:admin` — exit 0 (`apps/admin/out`); `npm test` — 27/27 файлів, 232/232 тести зелені (25/27 у sandbox + `agent.test.ts` і `siteSync.test.ts` поза sandbox); у `VADE_Cyber_Club` `node --test tests/*.test.mjs` (`50/50`), `check-headers.mjs` і `check-xss-lint.mjs` пройшли.

### 11 — Медіатека в Cloudflare R2

- **Гілки**: `feat/11-media-r2` у `Vade_Launcher` і `VADE_Cyber_Club` (НЕ злито в `main`).
- **Лаунчер (`Vade_Launcher`)**:
  - `packages/protocol/src/media.ts`, `packages/protocol/src/types.ts`, `packages/protocol/src/tv.ts`, `packages/protocol/src/siteContent.ts`: спільні константи (`MEDIA_MAX_IMAGE_BYTES` 2 МБ, `MEDIA_MAX_VIDEO_BYTES` 30 МБ), перевірка сигнатур `detectMediaSignature` (WebP, JPEG, PNG, MP4, WebM), валідатори `/media/<hash>.<ext>`, аудит-дії `'media.upload' | 'media.delete'`, підтримка `/media/…` у `isSafeTvImageRef` / `isSafePublicTvImageRef` та секції `SiteContent.gallery` (до 30 елементів, `/media/…` і `https://`).
  - `packages/kiosk/src/tv.ts` та експорт у `VADE_Cyber_Club/vade/tv.{html,js,css}`: відтворення `<video>` для `.mp4`/`.webm` слайдів без інлайнового `style=`, безпечний `/media/…` для слайдів і фонів QR-карток.
  - `apps/admin/src/main/mediaClient.ts`: `MediaClient` з кешем SHA-256 (`media_cache.json`) і локальним сховищем блобів (`media-cache/`), методи `uploadBuffer`, `uploadFile`, `list`, `delete`, `resolveCachedMedia`.
  - `apps/admin/src/main/tvStore.ts`, `tvPublisher.ts`, `tvServer.ts`, `index.ts`: збереження `/media/…`, одноразовий offload публічних слайдів і зображень QR-карток у R2 під час `TvPublisher.publish()` з фолбеком на base64 при `503`/`404`, LAN-маршрут `GET`/`HEAD /media/<key>`, IPC `media:list`, `media:upload-pick`, `media:delete` з перевіркою ролі власника (`media.manage`) та журналюванням аудиту.
  - `apps/admin/src/renderer/MediaView.tsx`, `shared/mediaUsage.ts`, `siteContent/ListsEditors.tsx`, `i18n/{uk,pl,en}.ts`: вкладка «Медіатека» (сітка файлів, розмір, де використовується через `collectMediaUsage`, копіювання `/media/…`, завантаження файлів, видалення невикористаних), редактор галереї сайту та паритет ключів перекладів (`uk`/`pl`/`en` по 749 ключів).
  - Тести: `packages/protocol/test/media.test.ts` (4 тести), `apps/admin/test/media.test.ts` (4 тести).
- **Сайт (`VADE_Cyber_Club`)**:
  - `wrangler.toml`: додано `[[r2_buckets]]` `binding = "MEDIA"`, `bucket_name = "vade-media"`.
  - `functions/_lib/media.js`, `functions/api/media.js`, `functions/api/media/[key].js`, `functions/media/[key].js`: `POST /api/media` з Bearer-авторизацією, валідацією сигнатур і лімітів, дедуплікацією за `sha256` (`<24 hex>.<ext>`), `GET /api/media` (список), `DELETE /api/media` і `DELETE /api/media/<key>`, публічні `GET`/`HEAD /media/<key>` із `Cache-Control: public, max-age=31536000, immutable`, `nosniff`, Edge Cache та підтримкою HTTP `Range` (`206 Partial Content`).
  - `vade/_headers`, `scripts/check-headers.mjs`, `vade/app.js`, синхронізовані `functions/_lib/{tv,map,site-content}-schema.js`: CSP для `/media/*` і `'self'` у `img-src`/`media-src`, додано `'gallery'` до `ALLOWED_CONTENT_KEYS`.
  - Тести: `tests/media.test.mjs` (2 тести).
- **Потрібно від власника**: створити R2-бакет `vade-media` (`npx wrangler r2 bucket create vade-media`) та підключити біндинг `MEDIA` у Cloudflare Pages.
- **Результат**: `npm run typecheck` — exit 0; `npm run build:admin` — exit 0 (`apps/admin/out`); `npm test` (27/29 у sandbox) + `apps/agent/test/agent.test.ts` і `packages/protocol/test/siteSync.test.ts` (поза sandbox) — 29/29 файлів, 240/240 тестів зелені; паритет перекладів `uk/pl/en` — 749/749; у `VADE_Cyber_Club` `node --test tests/*.test.mjs` (`52/52`), `check-headers.mjs` і `check-xss-lint.mjs` пройшли.

### 12 — Реєстр екранів

- **Гілки**: `feat/12-screens-registry` у `Vade_Launcher` і `VADE_Cyber_Club` (НЕ злито в `main`).
- **Лаунчер (`Vade_Launcher`)**:
  - `packages/protocol/src/{types,tv,defaults,site-tv-schema.entry}.ts`: `TvScreenConfig`, `TvDisplayConfig.screens` (`sceneId: 'map_promo'`, макс. 64), `TV_SCREEN_ID_RE` (`/^[a-zA-Z0-9-]{1,32}$/`), `isValidTvScreenId`, `sanitizeTvScreenId` (fallback `'default'`), `deriveTvHeartbeatUrl`, дія аудиту `'tv.screen_command'`.
  - `packages/kiosk/src/{config,tv}.{ts,html,css}`: читання `?screen=<id>` (`sanitizeScreenId` → `'default'`), LAN `?screen=<id>&w=&h=&v=` + SSE `welcome` → `POST /api/tv-hello` (`screen, width, height, userAgent, kioskVersion`), SSE-команди `reload` і `identify` (оверлей #tvIdentify на 10 с без inline `style=`), сайт-режим `POST /api/tv-heartbeat` раз на 60 с без токена (лише `screen, width, height`).
  - `apps/admin/src/main/{tvServer,tvScreens,tvStore,index}.ts`, `shared/api.ts`, `preload/index.ts`: реєстр LAN-екранів у `TvServer` (онлайн, `lastSeen`, лічильник вкладок `tabCount`, офлайн-історія), таргетовані `sendScreenCommand('reload' | 'identify')`, `fetchRemoteTvScreens` та `mergeTvScreens`, IPC `tv:screens-list`, `tv:screen-command` і live-подія `tv:screens-update` із кешуванням `lastRemoteTvScreens`.
  - `apps/admin/src/renderer/{TvView.tsx,HistoryView.tsx,styles.css,i18n/{uk,pl,en}.ts}`: таблиця «Екрани» в `TvView` (ID + копіювання URL, редагована назва, статус/вкладки/джерело, роздільність, остання активність, кнопки «Ідентифікувати» та «Оновити сторінку», додавання/видалення конфіг-екранів), паритет перекладів `uk/pl/en` — 778/778 ключів.
  - Тести: `packages/protocol/test/tv.test.ts` (11 тестів), `packages/kiosk/test/kiosk.test.ts` (5 тестів), `apps/admin/test/tv.test.ts` (16 тестів).
- **Сайт (`VADE_Cyber_Club`)**:
  - `functions/api/tv-heartbeat.js`: `POST /api/tv-heartbeat` без токена (лише `screen`, `width`, `height`, ліміт 512 Б, валідація `isValidTvScreenId`, D1 `tv_screens`, rate-limit 10 req/хв на IP та 25 с між запитами для одного IP+screen, макс. 100 екранів); `GET /api/tv-heartbeat` лише з адмін-токеном (`ADMIN_TOKEN`/`VADE_TOKEN`, `no-store`).
  - Експортовані `vade/tv.{html,js,css}` та згенеровані `functions/_lib/{tv,map,site-content}-schema.js`.
  - Тести: `tests/tv-heartbeat.test.mjs` (3 тести).
- **Результат**: `npm run typecheck` — exit 0; `npm run build:admin` — exit 0 (`apps/admin/out`); `npm test` (27/29 у sandbox) + `apps/agent/test/agent.test.ts` і `packages/protocol/test/siteSync.test.ts` (поза sandbox) — **29/29 файлів, 244/244 тестів** зелені; паритет перекладів `uk/pl/en` — 778/778; у `VADE_Cyber_Club` `node --test tests\*.test.mjs` (**55/55**), `check-headers.mjs` і `check-xss-lint.mjs` пройшли.

### 13 — Сцени TV

- **Гілки**: `feat/13-tv-scenes` у `Vade_Launcher` і `VADE_Cyber_Club` (НЕ злито в `main`).
- **Лаунчер (`Vade_Launcher`)**:
  - `packages/protocol/src/{types,tv,defaults,site-tv-schema.entry}.ts`: `TvScene`, `TvSceneType` (`map_promo`, `map_only`, `promo_full`, `prices`, `stream`, `announcement`, `night`), `TvSceneOptions`, `TvSlide.tags`, `TvDisplayConfig.scenes`, `screens[].sceneId`, `schemaVersion: 3` (автоматична міграція v1/v2 без `scenes` у одну сцену `map_promo`), санітайзер та валідатор URL Twitch/YouTube (`resolveStreamEmbedUrl`, `sanitizeTvStreamUrl`, помилка `bad_stream_url`).
  - `packages/kiosk/src/{config,i18n,tv}.{ts,html,css}` + модулі сцен у `packages/kiosk/src/scenes/{types,mediaHelpers,mapPromo,mapOnly,promoFull,prices,stream,announcement,night,index}.ts`: 7 сцен з єдиним інтерфейсом `render(state)`, перемикання без перезавантаження сторінки з CSS-переходом `.tv-scene-enter`, `?scene=<id>` для live-прев'ю, показ активного тарифу «зараз діє» на сцені `prices`, тег `night` і картка годинника `.tv-night__card` із затемненням на сцені `night`, портретний адаптив `1080×1920`.
  - `apps/admin/src/main/{tvServer,tvStore,index}.ts`, `apps/admin/src/shared/api.ts`, `apps/admin/src/preload/index.ts`: `GET /api/site-content` у `TvServer`, SSE-подія `content` при змінах `SiteContent`, збереження `scenes` і `slide.tags`, параметр `sceneId` у `openTvPreview`.
  - `apps/admin/src/renderer/{TvScenesPanel.tsx,TvView.tsx,styles.css,i18n/{uk,pl,en}.ts}`: редактор сцен (`TvScenesEditor`) з параметрами кожного типу, вибір сцени в таблиці «Екрани», тег `night` на слайдах, мультисценний 16:9 мініпрев'ю, паритет перекладів `uk/pl/en` — 806/806 ключів.
  - Тести: `packages/protocol/test/tv.test.ts` (12 тестів), `packages/kiosk/test/kiosk.test.ts` (6 тестів), `apps/admin/test/tv.test.ts` (17 тестів).
  - Візуальна перевірка: переглянуто 14 скриншотів у headless Chromium (усі 7 сцен у `1920×1080` та `1080×1920`); виявлено й усунено перекриття тексту фонового банера з годинником у сцені `night` через `.tv-night__card`.
- **Сайт (`VADE_Cyber_Club`)**:
  - `vade/_headers` і `scripts/check-headers.mjs`: додано `https://player.twitch.tv`, `https://www.youtube.com`, `https://www.youtube-nocookie.com` до `frame-src`.
  - Експортовані `vade/tv.{html,js,css}` і згенеровані `functions/_lib/{tv,map,site-content}-schema.js`.
  - Оновлено `tests/api.test.mjs` (`TV-03`: `schemaVersion: 3`, міграція v2→v3, `bad_stream_url`).
- **Результат**: `npm run typecheck` — exit 0; `npm run build:admin` — exit 0 (`apps/admin/out`); `npm test` (27/29 у sandbox) + `apps/agent/test/agent.test.ts` і `packages/protocol/test/siteSync.test.ts` (поза sandbox) — **29/29 файлів, 247/247 тестів** зелені; паритет перекладів `uk/pl/en` — 806/806; у `VADE_Cyber_Club` `node --test tests\*.test.mjs` (**55/55**), `check-headers.mjs` і `check-xss-lint.mjs` пройшли.

### 14 — Розклад сцен і дати банерів

- **Гілки**: `feat/14-15-tv-schedules-visuals` у `Vade_Launcher` і `VADE_Cyber_Club` (НЕ злито в `main`).
- **Лаунчер (`Vade_Launcher`)**:
  - `packages/protocol/src/{types,tv,site-tv-schema.entry}.ts`: `TvScreenScheduleRule` (`days`, `from`, `to`, `sceneId`), поля `days`/`timeFrom`/`timeTo` у `TvSlide`, чисті функції `resolveScreenState(config, screenId, now, tz = 'Europe/Warsaw')` (перше правило перемагає, перехід через північ, DST, fallback на `sceneId` екрана, фільтр дат/годин/тегів банерів) та `isSlideExpired`.
  - `packages/kiosk/src/{config,tv}.ts`, `scenes/{mapPromo,promoFull,night,types}.ts`: перерахунок активної сцени та банерів через `resolveScreenState`, підтримка `?at=<ISO>` для симуляції часу.
  - `apps/admin/src/renderer/{TvScheduleEditor.tsx,TvView.tsx,styles.css,i18n/{uk,pl,en}.ts}`: редактор розкладу екрана (дні тижня × години + сцена + вибір теми екрана), сірі картки прострочених банерів із позначкою «Завершився <дата>», кнопка «Прибрати прострочені», поля `startAt`/`endAt`/`days`/`timeFrom`/`timeTo` банера, превʼю «Що буде показано о …».
  - Тести: таблиця випадків `resolveScreenState` (північ, літній/зимовий час, порожній розклад, банер без дат) у `packages/protocol/test/tv.test.ts`.

### 15 — Візуальні доповнення TV

- **Гілки**: `feat/14-15-tv-schedules-visuals` у `Vade_Launcher` і `VADE_Cyber_Club` (НЕ злито в `main`).
- **Лаунчер (`Vade_Launcher`)**:
  - `packages/protocol/src/{types,tv,site-tv-schema.entry}.ts`: `TvSeasonalTheme` (`none` / `snow` / `halloween`) для конфігу й окремого екрана, `TvTickerConfig` (`enabled`, `speed`, `text.{pl,ua,en}`), `TvSceneOptions.largeCounters`, `TvSlide` (`focusX`, `focusY`, `zoom`), `SAFE_LOCAL_ASSET_RE` з підтримкою `.mp4`/`.webm` для локальних відео-банерів і ідемпотентна `appendTvQrUtm(qrText, screenId, siteUrl)` (`utm_source=tv&utm_medium=screen&utm_campaign=<id>`).
  - `packages/kiosk/src/`: `effects/seasonalCanvas.ts` (canvas для `snow`/`halloween` з авто-вимкненням при `prefers-reduced-motion` та `FPS < 30`), `ticker.ts` (бігучий рядок знизу без inline `style=`), `scenes/carousel.ts` (CSSOM `objectPosition`/`scale` та `<video muted playsinline>` з очікуванням `ended` на тривалість ролика), великі лічильники «вільно / зайнято» в `mapPromo.ts`/`mapOnly.ts`, UTM-інʼєкція для QR-карток сайту в `mediaHelpers.ts`.
  - `apps/admin/src/main/{tvStore,tvPublisher,tvServer,index}.ts`, `shared/api.ts`, `preload/index.ts`, `renderer/{TvVisualsPanel,TvScenesPanel,TvView}.tsx`: `importLocalAssetFile` (локальні `.mp4`/`.webm`), HTTP `Range` (`206`) у `tvServer.ts`, інʼєкція `siteUrl` у `/config.js`, offload локальних відео в R2 при публікації, повзунки `focusX`/`focusY`/`zoom` під превʼю, кнопки «Додати відео» та «З медіатеки».
  - Візуальна перевірка: переглянуто 4 скриншоти у headless Edge CDP (`task15-no-snow-1920x1080.png`, `task15-snow-1920x1080.png`, `task15-snow-1080x1920.png`, `task15-halloween-1920x1080.png`).
- **Сайт (`VADE_Cyber_Club`)**:
  - Експортовані `vade/tv.{html,js,css}` та синхронізовані `functions/_lib/{tv,map,site-content}-schema.js`; розширено `tests/api.test.mjs` (`TV-03` на діапазони санітайзера та розклад/тему/рядок).
- **Результат**: `npm run typecheck` — exit 0; `npm run build:admin` — exit 0 (`apps/admin/out`); `npm test` (27/29 у sandbox) + `apps/agent/test/agent.test.ts` і `packages/protocol/test/siteSync.test.ts` (поза sandbox) — **29/29 файлів, 251/251 тестів** зелені; паритет перекладів `uk/pl/en` — 857/857; у `VADE_Cyber_Club` `node --test tests\*.test.mjs` (**55/55**), `check-headers.mjs` і `check-xss-lint.mjs` пройшли.

### 16 — Екстрене оголошення

- **Гілки**: `feat/16-17-announce-reserved-tournaments` у `Vade_Launcher` і `VADE_Cyber_Club` (НЕ злито в `main`).
- **Лаунчер (`Vade_Launcher`)**:
  - `packages/protocol/src/{types,tv,defaults,site-tv-schema.entry}.ts`: `TvAnnouncementText`, `TvAnnouncementOverlay`, `TvDisplayConfig.announcement` і `announcementTemplates` (за замовч. «Зал закривається о 00:00», «Турнір починається через 10 хв»; шаблони не потрапляють у публічний конфіг), `sanitizeAnnouncementOverlay`, `resolveActiveAnnouncement`, `AuditAction: 'tv.announce'`.
  - `packages/kiosk/src/{tv,scenes/announcement}.ts`: миттєве перекриття сценою `announcement` поверх активної сцени через SSE `announce` або `cfg.announcement` (локалізований текст + таймер до `until`), автоматичне повернення після `until` чи SSE-очищення.
  - `apps/admin/src/main/{announce,tvServer,tvStore,index}.ts`, `shared/api.ts`, `preload/index.ts`, `renderer/{AnnounceModal,App,HistoryView}.tsx`: кнопка «Оголошення» у шапці (зі світловою індикацією активного), вибір 1/3 мови (`PL`/`UA`/`EN`), тривалість `1–30` хв, усі або вибрані екрани, редаговані шаблони, «Зняти», опційне `diag.notify` на онлайн-ПК із обовʼязковим підтвердженням при зайнятих ПК.
  - Тести: `packages/protocol/test/tv.test.ts`, `packages/kiosk/test/kiosk.test.ts`, `apps/admin/test/{tv,tournament}.test.ts`.
  - Візуальна перевірка: `task16-announce-1920x1080.png` (headless Edge CDP).

### 17 — Стан «заброньовано» і турніри

- **Гілки**: `feat/16-17-announce-reserved-tournaments` у `Vade_Launcher` і `VADE_Cyber_Club` (НЕ злито в `main`).
- **Лаунчер (`Vade_Launcher`)**:
  - `packages/protocol/src/{types,defaults,resolve,tournament,messages,site-tv-schema.entry}.ts`: `PublicPcStatus` += `'reserved'`, `PcReservation { from, to, note? }` (`note` ніколи не експортується на сайт/TV), `isReservationWindowActive`, `resolvePcReservation`, `ERR_RESERVED`, `Tournament` (формати `single_elimination` для сіток `4/8/16` із BYE і просуванням переможців `advanceBracketMatch`, та `table` із `computeTournamentStandings`), `TvSceneType` += `'tournament'`, `AuditAction: 'tournament.start' | 'tournament.finish'`.
  - `packages/kiosk/src/{config,i18n,mapRenderer,scenes/{tournament,mapPromo,mapOnly},tv}.{ts,css}`: колір `--reserved` (`#38bdf8`) на карті й у легенді + «заброньовано з HH:MM»; сцена `tournament` (сітки 4/8/16, таблиця, «Наступний матч», закріплені ПК, без інлайн-`style=`).
  - `apps/admin/src/main/{store,tournamentStore,tournamentManager,backup,hub,maintenanceQueue,tvServer,sitePublisher,tvPublisher,index}.ts`: блокування обслуговування заброньованих ПК (`ERR_RESERVED`) в `AgentHub` і `MaintenanceQueue`, `TournamentStore` (`tournaments.json` + `.bak` + бекап), `TournamentManager` («Почати» резервує ПК, перемикає екрани й планує сповіщення T-10хв через `diag.notify`; «Завершити» відновлює попередні сцени), `GET /api/tournament` і SSE `tournament`.
  - `apps/admin/src/renderer/{ReservationModal,PcsView,PcCard,TournamentsView,TvScenesPanel,SiteView,HistoryView}.tsx`: меню й бейдж «Заброньовано з HH:MM» у ПК, нова вкладка «Турніри» (створення/редагування/генерація сітки 4/8/16 або таблиці, рахунок і переможці, вибір ПК/екранів, «Почати» / «Завершити»).
  - Візуальна перевірка: `task17-reserved-map-1920x1080.png`, `task17-tournament-{4,8,16,table}-1920x1080.png`.
- **Сайт (`VADE_Cyber_Club`)**:
  - `functions/api/{club-status,status}.js`: підтримка `reserved` (`reservedFrom` → `since` без витоку `note`), окремий лічильник `counts.reserved`, ігнорування невідомих статусів для зворотної сумісності.
  - `vade/{club-map,app,config}.js`, `vade/styles.css`, експортовані `vade/tv.{html,js,css}` та синхронізовані `functions/_lib/{tv,map,site-content}-schema.js`; 4-мовні рядки `availability.state.reserved` і `availability.since.reserved`.
  - Тести: `tests/api.test.mjs` (`reserved` + `reservedFrom`, `counts.reserved`, невідомий статус, нуль приватного `note`).
- **Результат**: `npm run typecheck` — exit 0; `npm run build:kiosk` & `npm run build:admin` — exit 0; `npm test` (поза sandbox/включно з `agent.test.ts` & `siteSync.test.ts`: **31/31 файлів, 265/265 тестів** зелені); паритет перекладів `uk/pl/en` перевірено `newModules.test.ts`; у `VADE_Cyber_Club` `node --test tests\*.test.mjs` (**56/56**), `check-headers.mjs` і `check-xss-lint.mjs` (33 файли) пройшли.

### 18 — Дисплей-агент і живлення телевізора

- **Гілка**: `feat/18-display-agent` у `Vade_Launcher` (НЕ злито в `main`).
- **Протокол (`packages/protocol`)**:
  - `src/types.ts`, `src/messages.ts`, `src/resolve.ts`: команди `display.open {url}`, `display.reload`, `display.power {state}`, `display.status`, роль `AgentRole = 'gaming' | 'display'`, `screenId`, типізовані результати `DisplayActionResult` (`method: 'cec' | 'monitor' | 'dry-run' | 'none'`) та `DisplayStatusResult`, аудит `display.{open,reload,power}`, `ERR_DISPLAY_ROLE`, фільтр `isDisplayPc` у `isPcScheduled`, `buildAgentConfig` (вимикає розклад/детектор/очищення) та `buildSitePayload` (виключає TV-стіки з публічного статусу сайту).
- **Агент (`apps/agent`)**:
  - `src/win/display.ts`, `src/{store,main,agent,server}.ts`: роль `display` в `agent.json` і CLI (`--role display --screen <id> --kiosk-url <url>`), запуск Edge/Chrome `--kiosk` з ізольованим профілем у сесії користувача через задачу Планувальника (`S-1-5-32-545` + `conhost --headless`), вочдог автоперезапуску при зникненні процесу браузера (пауза при `power === 'off'`), керування живленням TV через `cec-client` (libCEC) із fallback на `SC_MONITORPOWER` у сесії користувача та поверненням методу у відповіді; відключено детектор присутності, нічне обслуговування та команди Steam для ролі `display`.
- **Лаунчер (`apps/admin`)**:
  - `src/main/{store,hub,tvServer,maintenanceQueue,index}.ts`, `src/shared/api.ts`, `src/preload/index.ts`: виключення дисплей-ПК із `/api/status` на TV-сервері, із черги обслуговування та ігрового залу; IPC і аудит `display:{open,reload,power,status}`.
  - `src/renderer/{App,PcsView,PcEditor,TvView,ShiftMacroModal,HistoryView}.tsx`, `src/renderer/i18n/{uk,pl,en}.ts`: вибір ролі й `screenId` у `PcEditor`, блок «Дисплей-агенти (міні-ПК / TV-стіки)» у `TvView` під «Екрани» («Відкрити кіоск», «Оновити», «Увімк. TV» / «Вимк. TV» з індикацією методу, «Скріншот» через `diag.screenshot`, WoL, бейджі прив'язки в таблиці екранів), увімкнення/вимкнення TV у макросах «Відкрити зал» / «Закрити зал» (`ShiftMacroModal`).
- **Тести і перевірки**:
  - `apps/agent/test/display.test.ts` (6 тестів: валідація URL, dry-run `display.*`, вочдог перезапуску, `cec-client` → `monitor` fallback, синтаксична перевірка PowerShell-скриптів, блокування ігрового обслуговування в ролі `display`), а також тести в `packages/protocol/test/site.test.ts`, `apps/admin/test/tv.test.ts`, `apps/admin/test/integration.test.ts`.
  - **Результат**: `npm run typecheck` — exit 0; `npm run build:kiosk` & `npm run build:admin` — exit 0; `npm test` (30/32 у sandbox + `agent.test.ts` та `siteSync.test.ts` поза sandbox) — **32/32 файлів, 274/274 тестів** зелені.
- **Потрібно від власника**: моделі телевізорів, чи є USB-CEC адаптер, які міні-ПК.

### 25 — Рушій правил і вбудовані правила

- **Гілка**: `feat/25-rules-engine` у `Vade_Launcher` (НЕ злито в `main`).
- **Протокол (`packages/protocol`)**:
  - `src/{rules,types,index}.ts`: модель `AutomationRule` (`when`, `if`, `then`, `cooldownMin`), `RulesConfig` (`dryRun`, `stopped`, `maxActionsPerMin` ≤ 20), `RuleRunLogEntry`, 5 вбудованих правил у `defaultBuiltinRules()` (усі вимкнені за замовчуванням), санітайзер із захистом від prototype pollution (`sanitizeRulesConfig`), оцінювачі умов (`occupancy_pct`, `time_range` із нічним переходом, `day_of_week`, `zone`, `pc_state`), `matchesRuleSchedule` і `resolveClubHoursForDate` (враховує `SiteContent.hours` і `exceptions`), аудит `rules.{save,trigger,kill_switch,dry_run_toggle}`.
- **Бекенд (`apps/admin`)**:
  - `src/shared/shiftMacros.ts`: спільні хелпери підготовки/закриття залу для `ShiftMacroModal` та дій правил.
  - `src/main/{eventBus,actionRegistry,rulesStore,rulesEngine,backup,index}.ts`, `src/shared/{access,api}.ts`, `src/preload/index.ts`: `ClubEventBus` (`pc.error_in_session`, `pc.offline`, `pc.disk_crit`, `tv.screen_offline`, `occupancy.changed`), `ActionRegistry` (15 дій включно з `hall.open`, `hall.close`, `tv.prune_expired`, `pc.incident_recover`, `screen.reload`), `RulesStore` (`rules.json` + `.bak` + `rules-log.json` + бекап у ZIP), `RulesEngine` (сухий прогін, `cooldownMin`, ковзне вікно ≤ 20 дій/хв, глобальний вимикач `stopped` доступний оператору й власнику), IPC-канали й події.
- **UI (`apps/admin/src/renderer`)**:
  - `App.tsx`, `RulesView.tsx`, `HistoryView.tsx`, `ShiftMacroModal.tsx`, `i18n/{uk,pl,en}.ts`: глобальна кнопка «Зупинити агента» / «Агент зупинено» у шапці, нова вкладка «Автоматизація» (перемикач сухого прогону, список правил із галочками, «Сухий тест», «Запустити», конструктор `Коли / Якщо / Тоді`, журнал спрацьовувань).
- **Тести і перевірки**:
  - `packages/protocol/test/rules.test.ts` (3 тести), `apps/admin/test/rules.test.ts` (3 тести: `RulesStore` + `.bak`, `cooldownMin`, `dryRun`, ліміт `20/хв`, глобальний вимикач і всі 5 вбудованих правил), `apps/admin/test/newModules.test.ts` (паритет `uk/pl/en` і відсутність сирої кирилиці в `RulesView.tsx`).
  - **Результат**: `npm run typecheck` — exit 0; `npm run build:kiosk` & `npm run build:admin` — exit 0; `npm test` (усі файли включно з `rules.test.ts`, `agent.test.ts` і `siteSync.test.ts`) — **34/34 файли, 280/280 тестів** зелені.

### 30 — Наскрізна перевірка, документація та реліз 0.7.0

- **Гілки**: `feat/30-e2e-docs-release` у `Vade_Launcher` та `VADE_Cyber_Club` (НЕ злито в `main`, теги не пушились).
- **Dev-стенд і сценарій (E2E)**:
  - `apps/agent/scripts/dev.mjs`: додано `--port`, `--data`, `--role gaming|display`, `--screen <id>` для запуску кількох фейкових `dry-run` ПК на окремих портах.
  - Прогін проти `wrangler pages dev` (локальні D1 і R2 на `:18788`), 3 фейкових агентів (`:17421`, `:17422`, дисплей `:17423`) та `TvServer`/видавців/рушія правил:
    - **PASS**: 0 (Wrangler D1+R2 + 3x агент), 1 (відкриття залу), 2 (зміна статусу ПК #1 → `occupied`, ПК #2 → `free`), 3 (синхронізація сайту й LAN-кіоску, виключення дисплей-ПК #91), 4 (публікація карти), 5 (ціна 19 + `promoBar` у D1), 6 (банер із датами + R2 завантаження `63ef318d96b5d0d0ceba6e04.png` з `Cache-Control: immutable`), 7 (розклад сцени `prices`), 8 (екстрене оголошення через LAN SSE + `/api/tv-config`), 9 (турнір: сітка, резервація `reserved`, звільнення після фінішу), 10 (закриття залу: очищено вільного, зайнятого пропущено, нічна сцена `night`, TV вимкнено).
    - **DEFERRED (очікувано)**: крок 11 («Ранковий звіт» — відкладене Завдання 20), крок 12 («Пропозиція агента і підтвердження» — відкладене Завдання 26).
    - **Аудит приватності (крок 13 — PASS)**: усі 7 публічних GET-маршрутів сайту (`/api/status`, `/api/map-layout`, `/api/tv-config`, `/api/site-content`, `/`, `/tv`, `/content.default.json`) не містять IP, MAC, імен ПК, імен гравців, приватних приміток, `WIFI:` чи токенів; захищені маршрути повертають `401` без токена.
- **Документація та реліз**:
  - `Vade_Launcher`: оновлено `README.md`, `docs/ARCHITECTURE.md`, `docs/PROTOCOL.md`, `docs/SITE_INTEGRATION.md`, створено `docs/DEPLOY_CHECKLIST.md` (порядок **Сайт → Лаунчер → Агенти по LAN**) та `CHANGELOG.md`; виправлено Р5 і Р7 (`.github/workflows/release.yml`: Node 26 + `draft: true`); версію піднято `0.6.0` → `0.7.0`.
  - `VADE_Cyber_Club`: створено кореневий `README.md` та оновлено `vade/README.md`.
- **Перевірки та збірка**:
  - `VADE_Cyber_Club`: `node --test tests\*.test.mjs` — **56/56** зелені; `check-headers.mjs` і `check-xss-lint.mjs` (33 файли) — OK.
  - `Vade_Launcher`: `npm run typecheck` — exit 0; `npm test` (поза sandbox, без пропусків) — **34/34 файли, 280/280 тестів** зелені; `npm run dist` — exit 0 (`VadeAgent.exe` 96.0 MB, `apps/admin/release/VadeLauncher-Setup-0.7.0.exe` ~148.5 MB / 155,763,225 байтів, `latest.yml`, `VadeLauncher-Setup-0.7.0.exe.blockmap`).
- **Відкладені завдання (залишено `не почато`)**: `19–24` та `26–29`.
