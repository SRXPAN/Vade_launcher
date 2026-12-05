# Vade Launcher

Локальна панель адміністратора та мережеві агенти для ігрового клубу: керування ігровими ПК і дисплей-стіками, нічне обслуговування, інтеграція з сайтом і R2-медіатекою, спільний LAN/web TV-кіоск, турніри й рушій правил автоматизації.

## Склад монорепозиторію

| Пакет / застосунок | Опис |
|---|---|
| `packages/protocol` | Спільні типи, схеми валідації та чиста логіка (`types`, `messages`, `resolve`, `tv`, `siteContent`, `mapLayout`, `rules`, HMAC-підпис, криптографія, генерація схем для сайту). |
| `packages/kiosk` | Єдиний TV-кіоск (сцени `map_promo`, `map_only`, `promo_full`, `prices`, `stream`, `announcement`, `night`, `tournament`, сезонні ефекти, розклад, відео-банери). Збирається для `TvServer` та експортується у `VADE_Cyber_Club/vade/tv.{html,js,css}` через `npm run kiosk:export`. |
| `apps/agent` | Windows-служба `VadeAgent.exe` (WebSocket `:7420`, WinSW) у ролях `gaming` (детектор присутності, нічне обслуговування, Steam, діагностика, деплой) та `display` (кіоск Edge/Chrome через Планувальник, вочдог, `cec-client` / монітор). |
| `apps/admin` | Десктопний застосунок адміністратора (Electron + React + Vite) із модулями `AgentHub`, `MaintenanceQueue`, `TvServer` (`:7425`, SSE/HTTP), видавцями на сайт (`SitePublisher`, `MapPublisher`, `TvPublisher`, `SiteContentPublisher`, `MediaClient`), `TournamentManager`, `ClubEventBus`, `ActionRegistry`, `RulesEngine`. |

## Вимоги та команди

- Node.js **26+** (потрібен прапорець `node --build-sea` для збірки `VadeAgent.exe`), npm workspaces.
- Інсталяція залежностей: `npm install`

| Команда | Призначення |
|---|---|
| `npm run dev` | Запуск адмін-панелі Electron у режимі розробки. |
| `npm run agent:dev` | Фейковий `dry-run` агент (`--port 7421 --data <dir> [--role gaming\|display] [--screen <id>]`). |
| `npm run typecheck` | Перевірка типів у `packages/*` та `apps/*`. |
| `npm test` | Збірка кіоску (`build:kiosk`) і прогін тестів Vitest. |
| `npm run build` | Збірка `kiosk`, `agent` (`VadeAgent.exe` + SHA-256) і `admin`. |
| `npm run dist` | Збірка NSIS-інсталятора `VadeLauncher-Setup-<version>.exe` в `apps/admin/release/`. |
| `npm run schemas:generate` | Експорт JSON-лімітів/схем у `VADE_Cyber_Club/functions/_lib/*-schema.js`. |
| `npm run kiosk:export` | Експорт зібраного `packages/kiosk` у `VADE_Cyber_Club/vade/tv.{html,js,css}`. |

## Локальний dev-стенд (кілька ПК + сайт)

1. Запустити локальний бекенд сайту (Cloudflare Pages + локальні D1 і R2) у сусідньому репозиторії `../VADE_Cyber_Club`:
   ```powershell
   npx wrangler pages dev --port 8788
   ```
2. Запустити кілька фейкових `dry-run` ПК на окремих портах і каталогах даних:
   ```powershell
   npm run agent:dev -- --port 7421 --data .dev/pc-1
   npm run agent:dev -- --port 7422 --data .dev/pc-2
   npm run agent:dev -- --port 7423 --data .dev/tv-1 --role display --screen lobby
   ```
3. Запустити лаунчер: `npm run dev`.

## Документація

- [Архітектура системи](docs/ARCHITECTURE.md)
- [Протокол Admin ↔ Agent](docs/PROTOCOL.md)
- [Інтеграція з сайтом (Pages + D1 + R2)](docs/SITE_INTEGRATION.md)
- [Чекліст розгортання і секретів](docs/DEPLOY_CHECKLIST.md)
- [Історія змін](CHANGELOG.md)
