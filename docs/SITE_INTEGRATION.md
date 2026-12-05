# Інтеграція з сайтом (Cloudflare Pages + D1 + R2)

Лаунчер інтегрується з сайтом клубу (`VADE_Cyber_Club`), розгорнутим на **Cloudflare Pages** із базою **D1 (`DB`)** і сховищем медіафайлів **R2 (`MEDIA`)**. Застарілий приклад Worker + KV більше не використовується.

## 1. Аутентифікація і токени

Усі захищені маршрути вимагають заголовок `Authorization: Bearer <token>`:
- **Адміністративні / лаунчерні ендпоінти**: `VADE_TOKEN` або `ADMIN_TOKEN` (в адмін-панелі лаунчера токен вводиться у «Інтеграція з сайтом»).
- **Репорти окремих ПК (`POST /api/report`)**: per-PC HMAC-SHA256 токен через `AGENT_MASTER` або fallback `AGENT_TOKEN`/`VADE_TOKEN` (коли `LEGACY_TOKENS === "true"`).
- **Експорт/керування бронюваннями (`/api/admin/bookings`)**: `BOOKING_ADMIN_TOKEN`, `ADMIN_TOKEN` або `VADE_TOKEN`.

Спроби підбору токена обмежуються по IP (HTTP `429`).

## 2. Ендпоінти сайту

### Публічні GET-маршрути (без токена, із жорсткою санітизацією)
| Маршрут | Опис |
|---|---|
| `GET /api/status` | Публічний статус ігрових ПК (`vade:N`, `zone`, `state`: `free`/`busy`/`reserved`/`maintenance`/`offline`, `pos`, `since` для броні) і лічильники `counts`. З валідним Bearer також розкриває `seen`/`detail`. |
| `GET /api/map-layout` | Публічна сітка карти клубу (`columns`, `rows`, `walls`, `landmarks`, `labels`, `zones`). |
| `GET /api/tv-config` | Публічний конфіг TV: `screens`, `scenes`, `slides`, `announcement`, `tournament`, `theme`, `seasonalTheme`. Приватні `qrText`, `WIFI:`, `localServer*`, секрети сюди не потрапляють. |
| `GET /api/site-content` | Повний контент сайту (`hours`, `zones`, `packages`, `promoBar`, `liveStream`, `games`, `reviews`, `faq`, `socials`) зі збереженим резервом `/content.default.json`. |
| `GET /media/<key>` | Файли медіатеки R2 з `Cache-Control: public, max-age=31536000, immutable` та підтримкою HTTP `Range` для відео. |

### Захищені / публікаційні маршрути
| Маршрут | Токен | Призначення |
|---|---|---|
| `POST /api/club-status` | `VADE_TOKEN` / `ADMIN_TOKEN` | Публікація статусів ПК з `SitePublisher` (`X-Vade-Event`, `X-Vade-Heartbeat`; debounce + ліміт на добу в UTC для економії записів D1). Дисплей-ПК не передаються. |
| `POST /api/map-layout` | `VADE_TOKEN` / `ADMIN_TOKEN` | Публікація карти залу з `MapPublisher`. |
| `POST /api/tv-config` | `VADE_TOKEN` / `ADMIN_TOKEN` | Публікація TV-конфігу з `TvPublisher` (після вивантаження локальних медіа в R2). |
| `GET /api/tv-heartbeat` | `VADE_TOKEN` / `ADMIN_TOKEN` | Перегляд онлайн-стану та роздільності віддалених екранів кіоску. |
| `POST /api/tv-heartbeat` | Публічний (rate-limit) | Пульс екрану поза LAN (раз на ~60 с: лише `screen` ID і роздільність). |
| `POST /api/site-content` | `VADE_TOKEN` / `ADMIN_TOKEN` | Публікація контенту сайту з `SiteContentPublisher` (формує версії в D1). |
| `GET /api/site-content/versions` | `VADE_TOKEN` / `ADMIN_TOKEN` | Список історичних ревізій контенту. |
| `POST /api/site-content/rollback` | `VADE_TOKEN` / `ADMIN_TOKEN` | Відкат контенту сайту до вибраної версії. |
| `GET / POST / DELETE /api/media` | `VADE_TOKEN` / `ADMIN_TOKEN` | Медіатека R2: картинки WebP/JPEG/PNG до **2 МБ**, відео MP4/WebM до **30 МБ**, перевірка magic bytes, імена `<sha256-prefix>.<ext>` і дедуплікація. |
| `GET / DELETE /api/admin/bookings` | `BOOKING_ADMIN_TOKEN` / `ADMIN_TOKEN` / `VADE_TOKEN` | Адміністрування та CSV-експорт онлайн-бронювань. |
| `POST /api/book` | Публічний + Turnstile | Онлайн-бронювання (активується прапором `BOOKING_ENABLED = "true"`). |

## 3. Гарантії приватності

- Ні на сайті, ні в публічному API не з'являються **IP-адреси, MAC-адреси, внутрішні імена ПК, імена гравців, запущені ігри/процеси, приватні примітки (`serviceNote`, `reservation.note`), паролі `WIFI:` чи токени доступу**.
- На LAN-кіоску (`TvServer :7425`) QR-картки (включно з Wi-Fi) показуються лише в межах локальної мережі клубу.
- При збереженні медіа в лаунчері посилання на сайт замінюються на `/media/<sha256-prefix>.<ext>`; старі `data:image/*` продовжують підтримуватися як сумісність (SVG заборонено санітайзерами).
