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
| | `wol.send` | Magic packet на всі мережі агента (`mac`) → `{ sent }`; у dry-run `sent = 0`. |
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

## 5. Хмарний міст (`apps/relay`, `packages/protocol/src/relay.ts`, `node.ts`)

Резервна дорога, коли адмін-ПК та ігрові ПК у різних ізольованих мережах. Агент сам тримає вихідний WebSocket до Worker'а `vade-relay` (Durable Object `RelayRoom`), адмінка підключається туди лише на вимогу.

- Адресу мосту власник один раз вписує в «Налаштування → Мережа» (у коді її немає: репозиторій публічний). Агенти отримують її з `config.apply` або з `agent.json` (`relayUrl`) експортованого інсталятора. Без адреси міст вимкнений.
- З'єднання: `wss://<міст>/r/<room>?role=agent&ids=<id,…>&v=<версія>` або `?role=admin&v=<версія>`.
- `room = HMAC(clubKey, "vade-relay-room/v1")`, `id = HMAC(clubKey, "vade-relay-mac/v1:<mac>")` (перші 24 hex). MAC, IP та імена ПК у Cloudflare не потрапляють.
- Усередині каналу йде той самий протокол (розділи 1–3), включно з рукостисканням. Кожен кадр зашифрований AES-256-GCM. Ключ каналу: `HMAC(clubKey, "vade-relay-channel/v1|<сіль адміна>|<сіль агента>")`. Сіль адміна їде в `open.d`, сіль агента — префіксом його першого кадру (`<сіль>.<кадр>`). Кадр: `seq u32 | part u16 | last u8 | 0 | шифротекст | tag` у base64url, частини по 512 КіБ. Повторений кадр закриває канал.

| Напрямок | Конверти |
|---|---|
| admin → міст | `{t:"open"\|"data"\|"close", a, ch, d?}` |
| міст → agent | `{t:"open"\|"data"\|"close", ch:"<sid адміна>/<ch>", d?}`; `close` з `<sid>/*` закриває всі канали адміна |
| agent → міст | `{t:"data"\|"close", ch, d?, p?:1}`; `p:1` — status/log |
| міст → admin | `{t:"data"\|"close", a, ch, d?}`, `{t:"agents", list, usage}`, `{t:"join", agent}`, `{t:"leave", id}`, `{t:"limit", usage}`, `{t:"usage", usage}` |

`d` у `close` — код закриття WebSocket. Коди мосту: `1013` — добовий ліміт, `4009` — підключився інший агент із тим самим id.

**Коли використовується.** Адмінка завжди спершу пробує LAN. Міст — після 2 невдалих прямих спроб поспіль. На мосту раз на 5 хв іде TCP-перевірка `host:port` (1,5 с); якщо ПК відповідає, адмінка підключається напряму і лише потім закриває канал мосту. Якщо агент мовчить 2 хв, адмінка запитує `status.get`. ПК, який відповідає напряму, але відхиляє ключ, на міст не переходить.

**Коли адмінка тримає з'єднання.** Без каналів воно закривається через 2 хв. Виняток: якщо в списку є офлайн-ПК з мережі, у якій немає адмін-ПК, або офлайн-ПК, який раніше працював через міст, з'єднання лишається (це безкоштовно), щоб побачити агента одразу після його появи. Якщо агента на мосту немає, повторне питання про нього — через 10 хв, а коли LAN явно працює (сусідні ПК на зв'язку напряму) — через годину. Тобто просто вимкнений ПК теж коштує кілька підключень на добу (найгірший випадок, коли вимкнені всі, — близько 144), а поки всі ПК на зв'язку напряму, адмінка до мосту не підключається.

**Запобіжники витрат.** Одиниця = 1 підключення або 20 вхідних повідомлень. `RELAY_DAILY_LIMIT` = 9000 на добу UTC: від 75 % міст відкидає `p:1`, на 100 % — усе, і не приймає нових підключень. Агент чекає після цього 30 хв. З'єднання, які швидко рвуться, повторюються дедалі рідше (до 30 хв), а агент, якого повністю витіснив інший, — до 4 год. Спільний для кількох ПК MAC (віртуальний адаптер) переходить до новішого з'єднання, решта id лишається. Ліміт рахується на кімнату, а не на весь акаунт Cloudflare. Через міст status іде не частіше ніж раз на 30 с (5 с під час завдання), з журналу — лише warn/error.

**Не працює через міст:** `agent.selfUpdate`, `deploy.file`, TV-сервер (усе це HTTP по LAN).

**Wake-on-LAN.** Broadcast не виходить за межі мережі, тому для ПК з іншої мережі адмінка просить онлайн-агента виконати `wol.send` (спершу дисплей-ПК, потім ПК тієї самої /24).

Деплой: `cd apps/relay; $env:WRANGLER_SEND_METRICS='false'; npx --yes wrangler@4 deploy`.

## 6. Спільні доменні моделі й чисті функції

- `AgentRole` (`'gaming' | 'display'`), `PcReservation` (`reserved`, `reservedFrom`, приватний `note` не передається на сайт).
- `TvDisplayConfig`: `screens[]` (з `sceneId` і тижневим розкладом), `scenes[]` (`map_promo`, `map_only`, `promo_full`, `prices`, `stream`, `announcement`, `night`, `tournament`), `slides[]` (з датами/часом, тегами, відео, `focusX`/`focusY`/`zoom`), `qrCards[]`, `seasonalTheme`, `announcement`.
- `screens?: string[]` на елементах `slides`, `scenes`, `schedule`, `qrCards`, `ticker` (і `ticker.items`), `announcement`, ефектах: кому показувати. Немає поля або порожній масив — усім; `['-']` — нікому. Старі конфіги без поля працюють як раніше, `schemaVersion` лишається 3.
- `TvDisplayConfig.schedule[]` — спільний розклад для кількох екранів; `screens[].override {sceneId, until|null}` — примусова сцена (сильніша за розклад); `screens[].hud` — годинник і лічильники окремого екрана.
- `TvSceneOptions.pricesView` (`all | zones | packages`) і `priceZones[]` — що саме показує сцена `prices`. Ціни беруться лише з `SiteContent`; зона без ціни показує «Ціну уточнюйте в адміністратора» мовою екрана.
- `resolveScreenState(config, screenId, now, tz)` — детерміновано обчислює активну сцену, слайди та оголошення (використовується в лаунчері й кіоску).
- `SiteContent` (години + винятки на дату, ціни, `promoBar`, `liveStream` з `autoOffAt`, ігри/залізо, відгуки, FAQ, соцмережі).
- `Tournament`, `AutomationRule`, `RulesConfig` (зі строгими санітайзерами проти prototype pollution).
