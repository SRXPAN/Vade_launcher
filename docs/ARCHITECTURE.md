# Архітектура Vade Launcher

## Загальна схема

```text
+-------------------------------------------------------------------+
| Адмін-ПК (apps/admin, Electron)                                   |
|  - AgentHub (WS клієнт до :7420)  - MaintenanceQueue & Macros     |
|  - TvServer (:7425 SSE/HTTP)      - TournamentManager             |
|  - Publishers (Site / Map / TV / SiteContent) + MediaClient (R2)  |
|  - ClubEventBus + ActionRegistry + RulesEngine (rules.json)       |
+-------------------+-------------------------+---------------------+
                    | LAN WS/HMAC (:7420)     | HTTPS Bearer (VADE_TOKEN)
        +-----------+-----------+             v
        v                       v     Cloudflare Pages + D1 (DB) + R2 (MEDIA)
  Ігрові ПК (role=gaming)   Дисплей-стіки     - /api/club-status, /api/status
  VadeAgent.exe (:7420)     (role=display)    - /api/map-layout, /api/site-content
  - Steam / Clean / Power   - Edge/Chrome     - /api/tv-config, /api/tv-heartbeat
  - Diag / Deploy           - Watchdog        - /api/media, /media/<key>
  - Presence reporter       - CEC / monitor   - /tv (packages/kiosk export)
```

## Пакети та компоненти

### 1. `@vade/protocol` (`packages/protocol`)
Єдине джерело істини для обох застосунків і генерації серверних валідаторів сайту:
- Типи й дефолти (`src/types.ts`, `src/defaults.ts`): `PcConfig`, `AgentRole` (`gaming` | `display`), `PcReservation`, `TvDisplayConfig` (`screens`, `scenes`, `slides`, `qrCards`, `announcement`), `SiteContent`, `MapLayout`, `Tournament`, `AutomationRule`, `RulesConfig`.
- Повідомлення WebSocket (`src/messages.ts`) та HMAC-SHA256 аутентифікація з одноразовими нонсами й ECDH/AES-GCM-обміном секретами (`src/crypto.ts`).
- Чиста логіка (`src/resolve.ts`, `src/tv.ts`, `src/rules.ts`): побудова публічного payload без приватних полів, фільтрація дисплей-ПК, `resolveScreenState` (вибір сцени за розкладом у часовій зоні, активних банерів і оголошень), санітайзери, оцінювач умов і розкладу правил.
- Контент на окремі телевізори (`src/tvTargets.ts`, `src/tvRouting.ts`): кожен банер, сцена, правило розкладу, рядок, QR-картка, ефект чи оголошення має необов'язкове поле `screens`. Порожнє означає «всі екрани», `['-']` означає «ніде». `filterTvConfigForScreen` лишає в конфігу тільки те, що призначено екрану, `resolveTvNow` вирішує, яку сцену показати (примусова → розклад → основна), а `applySceneFallback` замінює сцену без контенту, щоб екран не був порожнім.
- Злиття чернеток (`src/merge.ts`): `merge3` накладає правки адміна на свіжу збережену версію, тому зміни, які програма зробила сама (турнір, правило, публікація), не губляться.
- Кодогенерація для сайту (`scripts/generate-site-schemas.mjs` → `VADE_Cyber_Club/functions/_lib/{tv,map,site-content}-schema.js`).

### 2. `@vade/kiosk` (`packages/kiosk`)
Спільний веб-інтерфейс TV-кіоску. Працює в двох режимах без дублювання коду:
- **LAN**: обслуговується `TvServer` (`:7425`) із SSE-потоком `/api/events` (миттєві події статусу, карти, оголошень, команд `reload` / `identify`, турніру, клієнтський `hello` з `?screen=<id>`, роздільністю й сценою, яка реально показується). Сервер віддає кожному телевізору лише його частину конфігу; `?preview=1` вмикає режим прев'ю в адмінці (такий клієнт не рахується телевізором).
- **Site (`/tv`)**: експортується через `npm run kiosk:export` у `VADE_Cyber_Club/vade/tv.{html,js,css}` та періодично опитує `/api/status`, `/api/map-layout`, `/api/tv-config`, `/api/site-content`, звітуючи `POST /api/tv-heartbeat`.

Модульні сцени (`render(state)`): `map_promo`, `map_only`, `promo_full`, `prices`, `stream` (Twitch/YouTube поверх лічильників), `announcement` (екстрений банер поверх поточної сцени до `until`), `night`, `tournament` (сітка 4/8/16 + таблиця).

### 3. `@vade/agent` (`apps/agent`)
Windows-служба під WinSW (у dev-режимі `apps/agent/scripts/dev.mjs` підтримує `--dry-run`, `--port`, `--data`, `--role`, `--screen`):
- **`gaming` (типово)**: відстеження сесій користувача (`session-*.json` через Планувальник завдань), захист зайнятих і заброньованих ПК (`ERR_OCCUPIED`, `ERR_RESERVED`), нічне й швидке очищення, Steam-апдейтер і керування іграми, діагностика (процеси, скріншоти, повідомлення `diag.notify`, відновлення герцовки), деплой файлів/команд, самооновлення з автоматичним відкатом.
- **`display`**: міні-ПК / TV-стік біля екрана. Ігрові команди очищення/оновлення заборонені (`ERR_DISPLAY_ROLE`); запускає Edge/Chrome `--kiosk` на `/tv?screen=<id>` у сесії користувача з вочдогом; керує живленням TV через `cec-client` (libCEC) або fallback через сигнал монітора (`SC_MONITORPOWER`).

### 4. `@vade/admin` (`apps/admin`)
Electron-застосунок адміністратора (`src/main` + `src/preload` + `src/renderer`):
- **Stores & Security**: налаштування, `pcs.json`, резервування, аудит, бекап у ZIP, ролі доступу («Оператор» vs «Власник» через PIN).
- **Видавці у Cloudflare Pages (D1 + R2)**:
  - `SitePublisher` → `POST /api/club-status` (debounce + heartbeat, без приватних полів, без display-ПК).
  - `MapPublisher` → `POST /api/map-layout`.
  - `SiteContentPublisher` → `GET/POST /api/site-content` (зберігає `promoBar`, години, ціни, стрім, ігри, відгуки тощо).
  - `MediaClient` & `TvPublisher` → завантаження локальних медіафайлів у R2 через `POST /api/media` (кеш за SHA-256) та публікація `TvDisplayConfig` у `POST /api/tv-config` (без `WIFI:` секретів чи локальних параметрів).
- **Турніри (`TournamentManager`)**: створення сіток 4/8/16 і таблиць, резервування ПК учасників, автопоказ сцени `tournament`, нагадування за 10 хв до матчу через `diag.notify`.
- **Автоматизація (`ClubEventBus`, `ActionRegistry`, `RulesStore`, `RulesEngine`)**: реакція на події або розклад, `rules.json` + `.bak`, `dryRun`, `cooldownMin`, ліміт 20 дій/хв і глобальний вимикач «Зупинити агента» в шапці.

## Сховище на сайті (`VADE_Cyber_Club`)

Дані сайту зберігаються в **Cloudflare D1** (`DB`, таблиці стану ПК, карти, TV-конфігу, версій `site_content`, бронювань та heartbeat екранів) і **Cloudflare R2** (`MEDIA`, зображення до 2 МБ та відео до 30 МБ за префіксом SHA-256). Деталі — у [SITE_INTEGRATION.md](SITE_INTEGRATION.md).
