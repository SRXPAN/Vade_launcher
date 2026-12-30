# Протокол Admin ↔ Agent (`packages/protocol`)

Транспорт: **WebSocket** (`ws://<ip>:7420` за замовчуванням), текстові JSON-кадри.
Код описано у `packages/protocol/src/messages.ts` і `packages/protocol/src/types.ts`.

## 1. Аутентифікація та обмін ключами

1. Під час підключення агент надсилає виклик:
   `{ "t": "challenge", "nonce": "<A>", "protocol": <number> }`
2. Адмін відповідає HMAC-SHA256 на спільному `clubKey`:
   `{ "t": "auth", "nonce": "<B>", "mac": HMAC(clubKey, "auth|A|B"), "client": "<name>" }`
3. Агент перевіряє `mac` і підтверджує сесію:
   `{ "t": "hello", "proof": HMAC(clubKey, "agent|B|A"), "info": AgentInfo, "status": AgentStatus }`

Коди закриття WebSocket:
- `4001` (`CLOSE_AUTH_FAILED`) — невірний HMAC
- `4002` (`CLOSE_AUTH_TIMEOUT`) — таймаут рукостискання
- `4003` (`CLOSE_PROTOCOL`) — помилка формату/протоколу
- `4004` (`CLOSE_NOT_ALLOWED`) — IP не з підмережі агента і не входить до `allowFrom` (порожній `allowFrom` пускає всіх; ключ клубу потрібен завжди)
- `4005` (`CLOSE_NOT_CONFIGURED`) — відсутній `clubKey` або конфігурація

Для `steam.login` секрет пароля шифрується (`SealedSecret { iv, ct, tag }`).

## 2. Запити, відповіді та події

- Запит: `{ "t": "req", "id": "<uuid>", "cmd": "<CommandName>", "args": { ... } }`
- Відповідь: `{ "t": "res", "id": "<uuid>", "ok": true, "result": ... }` або `{ "t": "res", "id": "<uuid>", "ok": false, "error": "...", "code": "..." }`
- Подія: `{ "t": "evt", "ev": "status" | "log" | "power.pending", "data": ... }`

### Коди помилок (`ERR_*`)
- `occupied` (`ERR_OCCUPIED`) — на ПК гравець; потрібен `force: true`.
- `reserved` (`ERR_RESERVED`) — ПК заброньовано або задіяно в активному турнірі; потрібен `force: true`.
- `busy` (`ERR_BUSY`) — уже виконується задача / очищення / оновлення.
- `hash_mismatch` (`ERR_HASH`) — не збігається SHA-256 при самооновленні.
- `not_service` (`ERR_NOT_SERVICE`) — самооновлення доступне лише для встановленої Windows-служби.
- `display_role` (`ERR_DISPLAY_ROLE`) — ігрові команди обслуговування вимкнено в ролі `display`.

## 3. Команди (`Commands` у `messages.ts`)

| Категорія | Команда | Призначення |
|---|---|---|
| Базові | `status.get` | Поточний `AgentStatus` (зайнятість, телеметрія, роль, pending power). |
| | `config.apply` | Застосування розкладу, налаштувань очищення, ролі (`gaming`/`display`), `screenId`, телеметрії. |
| | `log.history` | Останні N рядків журналу агента. |
| | `time.sync` | Запуск `w32time` і `w32tm /resync /force`. |
| | `agent.selfUpdate` | Завантаження нового `VadeAgent.exe`, перевірка `sha256`, заміна й рестарт служби (з авто-відкатом). |
| Обслуговування і живлення | `job.start` | Запуск нічного/сервісного обслуговування (`mode`, `force`). |
| | `job.cancel` | Скасування поточної задачі обслуговування. |
| | `session.clean` | Швидке післясесійне очищення (`force`). |
| | `power` / `power.cancel` | Вимкнення або перезапуск із затримкою `delaySec` / скасування. |
| Ігри (Steam) | `steam.login` | Вхід службовим акаунтом Steam (з підтримкою Steam Guard). |
| | `games.list` | Перелік встановлених Steam-ігор (`InstalledSteamGame[]`). |
| | `games.install` | Встановлення гри за `appId` (у вибрану бібліотеку). |
| | `games.uninstall` | Видалення гри за `appId` і `libraryPath`. |
| Діагностика та керування | `diag.processes` | Список активних процесів ПК. |
| | `diag.killProcess` | Завершення процесу за `pid`. |
| | `diag.restartExplorer` | Перезапуск `explorer.exe`. |
| | `diag.screenshot` | Скріншот робочого столу / екрана. |
| | `diag.bundle` | Збір діагностичного пакета логів/стану. |
| | `diag.notify` | Повідомлення на екран гравця (`DiagNotifyArgs`). |
| | `diag.restoreRefreshRate` | Відновлення заданої частоти оновлення монітора. |
| | `diag.restartLauncher` | Перезапуск клубного лаунчера/оболонки. |
| Розгортання | `deploy.exec` | Виконання команди/скрипта з контролем таймауту. |
| | `deploy.file` | Запис файлу на ПК з перевіркою шляху й хешу. |
| Дисплей (`display`) | `display.open` | Відкриття URL `/tv?screen=<id>` у Edge/Chrome `--kiosk` і постановка під вочдог. |
| | `display.reload` | Перезавантаження відкритого вікна кіоску. |
| | `display.power` | Керування живленням TV (`on` \| `off`): HDMI-CEC (`cec-client`) або fallback монітора. |
| | `display.status` | Стан браузера кіоску, метод живлення, `screenId`, активний URL. |

## 4. UDP-маячок виявлення (`DiscoveryBeacon`)

Агент періодично надсилає безсекретний UDP-пакет:
```json
{ "t": "vade.beacon", "v": 1, "port": 7420, "hostname": "PC-01", "macs": ["aa:bb:cc:dd:ee:01"] }
```
Це дозволяє `AgentHub` автоматично оновлювати IP-адресу ПК при зміні DHCP за MAC-адресою.

## 5. Спільні доменні моделі й чисті функції

- `AgentRole` (`'gaming' | 'display'`), `PcReservation` (`reserved`, `reservedFrom`, приватний `note` не передається на сайт).
- `TvDisplayConfig`: `screens[]` (з `sceneId` і тижневим розкладом), `scenes[]` (`map_promo`, `map_only`, `promo_full`, `prices`, `stream`, `announcement`, `night`, `tournament`), `slides[]` (з датами/часом, тегами, відео, `focusX`/`focusY`/`zoom`), `qrCards[]`, `seasonalTheme`, `announcement`.
- `screens?: string[]` на елементах `slides`, `scenes`, `schedule`, `qrCards`, `ticker` (і `ticker.items`), `announcement`, ефектах: кому показувати. Немає поля або порожній масив — усім; `['-']` — нікому. Старі конфіги без поля працюють як раніше, `schemaVersion` лишається 3.
- `TvDisplayConfig.schedule[]` — спільний розклад для кількох екранів; `screens[].override {sceneId, until|null}` — примусова сцена (сильніша за розклад); `screens[].hud` — годинник і лічильники окремого екрана.
- `TvSceneOptions.pricesView` (`all | zones | packages`) і `priceZones[]` — що саме показує сцена `prices`. Ціни беруться лише з `SiteContent`; зона без ціни показує «Ціну уточнюйте в адміністратора» мовою екрана.
- `resolveScreenState(config, screenId, now, tz)` — детерміновано обчислює активну сцену, слайди та оголошення (використовується в лаунчері й кіоску).
- `SiteContent` (години + винятки на дату, ціни, `promoBar`, `liveStream` з `autoOffAt`, ігри/залізо, відгуки, FAQ, соцмережі).
- `Tournament`, `AutomationRule`, `RulesConfig` (зі строгими санітайзерами проти prototype pollution).
