# Чекліст розгортання та релізу (v0.7.0)

## 1. Прив'язки й секрети Cloudflare (`VADE_Cyber_Club`)

### Прив'язки (`wrangler.toml` / Cloudflare Pages → Settings → Functions)
| Тип | Змінна | Ресурс | Призначення |
|---|---|---|---|
| D1 Database | `DB` | `vade-pcs` | Стани ПК, карта, TV-конфіг, версії `site_content`, бронювання, heartbeat екранів. |
| R2 Bucket | `MEDIA` | `vade-media` | Картинки (до 2 МБ) та відео (до 30 МБ) медіатеки `/media/<key>`. |

Якщо R2-бакет ще не створено:
```powershell
npx wrangler r2 bucket create vade-media
```

### Змінні середовища та секрети Cloudflare Pages
| Змінна | Обов'язковість | Призначення |
|---|---|---|
| `VADE_TOKEN` | Обов'язкова | Токен Bearer для лаунчера (`SitePublisher`, `MapPublisher`, `TvPublisher`, `SiteContentPublisher`, `MediaClient`). |
| `ADMIN_TOKEN` | Рекомендована | Адміністративний Bearer-токен для службових запитів і резервного адмін-доступу. |
| `LEGACY_TOKENS` | `"true"` під час міграції | Дозволяє старий формат токенів для `/api/report` (`AGENT_TOKEN` / `VADE_TOKEN`). |
| `AGENT_MASTER` | Рекомендована | Майстер-ключ для per-PC HMAC-токенів у `POST /api/report`. |
| `AGENT_TOKEN` | Опційна (legacy) | Спільний legacy-токен агентів (використовується лише при `LEGACY_TOKENS="true"`). |
| `BOOKING_ENABLED` | `"false"` / `"true"` | Feature-прапор для `POST /api/book`. |
| `BOOKING_ADMIN_TOKEN` | Опційна | Окремий токен для читання/експорту `/api/admin/bookings`. |
| `TURNSTILE_SECRET_KEY` | Якщо `BOOKING_ENABLED="true"` | Серверна перевірка Cloudflare Turnstile (fail-closed). |
| `IP_HASH_SALT` | Рекомендована для броні | Сіль хешування IP клієнтів у бронюваннях. |
| `OWNER_TOKEN` | **Заплановано (відкладено, Завдання 23)** | Секрет для майбутньої панелі власника; у v0.7.0 ще не використовується. |

---

## 2. Суворий порядок розгортання

Завжди дотримуйтесь послідовності **Сайт → Лаунчер → Агенти по LAN**:

### Крок A — Сайт (`VADE_Cyber_Club`)
1. Перевірити в Cloudflare Pages наявність прив'язок `DB` (D1) і `MEDIA` (R2) та всіх секретів вище.
2. Локально виконати повну перевірку перед релізом у production:
   ```powershell
   node --test tests\*.test.mjs
   node scripts\check-headers.mjs
   node scripts\check-xss-lint.mjs
   ```
3. Задеплоїти сайт (`npx wrangler pages deploy` або злиття в production-гілку).
4. Перевірити живі публічні GET-ендпоінти без токена (`/api/status`, `/api/map-layout`, `/api/tv-config`, `/api/site-content`) і впевнитися, що `/api/media` та інші закриті маршрути повертають `401` без Bearer.

### Крок B — Лаунчер (`Vade_Launcher`, адмін-ПК)
1. Зробити резервну копію налаштувань лаунчера (вбудований ZIP-бекап у вкладці «Налаштування»).
2. Встановити `VadeLauncher-Setup-0.7.0.exe` (з `apps/admin/release/` або draft-релізу GitHub).
3. Перевірити «Сайт клубу» → «Підключення»: URL `https://<ваш-домен>/api/club-status` і актуальний `VADE_TOKEN`. Натиснути «Тест» (`200 OK`).
4. Опублікувати на сайт у порядку:
   - карту залу;
   - контент сайту («Сайт клубу» → «Контент»);
   - конфігурацію TV (автоматично завантажить локальні зображення/відео в R2).
   - *Якщо це перше оновлення зі старої версії до Завдання 02: обов'язково перепублікувати TV, щоб затерти старі QR-дані в D1, і змінити пароль клубного Wi-Fi.*

### Крок C — Агенти на ігрових ПК та дисплей-стіках (LAN)
1. У лаунчері переконатися, що новий `VadeAgent.exe` + `agent-version.json` доступний для оновлення по LAN.
2. Поступово оновити ігрові ПК (роль `gaming`) та міні-ПК біля телевізорів (роль `display` зі встановленим `screenId`), перевірити статус онлайн і `display.status`.
3. Якщо планується використання правил у вкладці «Автоматизація», спершу залишити режим **«Сухий прогін»** на одну зміну й перевірити журнал перед активацією.

---

## 3. Процедура відкату (Rollback)

- **Сайт**: у Cloudflare Pages → Deployments відкотити до попереднього успішного деплою; для контенту в D1 можна скористатися `POST /api/site-content/rollback`.
- **Лаунчер**: встановити попередній інсталятор і розпакувати/відновити ZIP-бекап даних адмін-панелі (`settings.json`, `pcs.json`, `map_layout.json`, `tv.json`, `site-content.json`, `tournaments.json`, `rules.json`).
- **Агент**: при невдалому запуску нового `VadeAgent.exe` після `agent.selfUpdate` вбудований механізм самооновлення автоматично повертає попередній бінарний файл і перезапускає Windows-службу.
