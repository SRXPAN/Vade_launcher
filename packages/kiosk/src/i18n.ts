import type { LangOption, LocalizedValue, VadeSiteConfig } from './config';

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const LANG_ALIASES: Record<string, string> = { ua: 'uk' };

const DEFAULT_LANGS: LangOption[] = [
  { code: 'pl', label: 'PL', name: 'Polski', locale: 'pl-PL' },
  { code: 'uk', label: 'UA', name: 'Українська', locale: 'uk-UA' },
  { code: 'en', label: 'EN', name: 'English', locale: 'en-GB' },
  { code: 'ru', label: 'RU', name: 'Русский', locale: 'ru-RU' },
];

const DEFAULT_UI: Record<string, unknown> = {
  availability: {
    state: {
      free: { pl: 'Wolny', uk: 'Вільний', en: 'Free', ru: 'Свободен' },
      busy: { pl: 'Zajęty', uk: 'Зайнятий', en: 'Busy', ru: 'Занят' },
      reserved: { pl: 'Zarezerwowane', uk: 'Заброньовано', en: 'Reserved', ru: 'Забронировано' },
      maintenance: { pl: 'Serwis', uk: 'Сервіс', en: 'Maintenance', ru: 'Сервис' },
      offline: { pl: 'Wyłączony', uk: 'Вимкнено', en: 'Off', ru: 'Выключен' },
    },
    since: {
      reserved: {
        pl: 'zarezerwowane od {time}',
        uk: 'заброньовано з {time}',
        en: 'reserved from {time}',
        ru: 'забронировано с {time}',
      },
    },
    updated: {
      pl: 'Stan na {time}',
      uk: 'Станом на {time}',
      en: 'As of {time}',
      ru: 'По состоянию на {time}',
    },
    otherZone: {
      pl: 'Pozostałe',
      uk: 'Інші',
      en: 'Other',
      ru: 'Другие',
    },
    map: {
      label: {
        pl: 'Mapa sali VADE',
        uk: 'Карта залу VADE',
        en: 'VADE hall map',
        ru: 'Карта зала VADE',
      },
      entrance: { pl: 'Wejście', en: 'Entrance', uk: 'Вхід', ru: 'Вход' },
      admin: { pl: 'Admin', en: 'Admin', uk: 'Адмін', ru: 'Админ' },
      wc: 'WC',
      exit: { pl: 'Wyjście', en: 'Exit', uk: 'Вихід', ru: 'Выход' },
      bar: { pl: 'Bar', en: 'Bar', uk: 'Бар', ru: 'Бар' },
      lounge: { pl: 'Strefa relaksu', en: 'Lounge', uk: 'Зона відпочинку', ru: 'Зона отдыха' },
      console: { pl: 'Konsola', en: 'Console', uk: 'Консоль', ru: 'Консоль' },
      stairs: { pl: 'Schody', en: 'Stairs', uk: 'Сходи', ru: 'Лестница' },
      playstation: 'PS5',
      fridge: { pl: 'Lodówka', en: 'Fridge', uk: 'Холодильник', ru: 'Холодильник' },
      regular: 'Regular',
      stream: 'Stream',
    },
    tv: {
      title: {
        pl: 'WOLNE KOMPUTERY',
        uk: "ВІЛЬНІ КОМП'ЮТЕРИ",
        en: 'FREE PCS',
        ru: 'СВОБОДНЫЕ ПК',
      },
      reconnecting: {
        pl: 'Ponowne łączenie…',
        uk: 'Перепідключення…',
        en: 'Reconnecting…',
        ru: 'Переподключение…',
      },
      loading: {
        pl: 'Łączenie…',
        uk: 'Підключення…',
        en: 'Connecting…',
        ru: 'Подключение…',
      },
    },
    scenes: {
      pricesTitle: {
        pl: 'Cennik',
        uk: 'Ціни',
        en: 'Prices',
        ru: 'Цены',
      },
      askPrice: {
        pl: 'O cenę zapytaj administratora',
        uk: 'Ціну уточнюйте в адміністратора',
        en: 'Ask the administrator for the price',
        ru: 'Цену уточняйте у администратора',
      },
      zoneWord: { pl: 'Strefa', uk: 'Зона', en: 'Zone', ru: 'Зона' },
      packageWord: { pl: 'Pakiet', uk: 'Пакет', en: 'Package', ru: 'Пакет' },
      hourShort: { pl: 'godz.', uk: 'год', en: 'h', ru: 'ч' },
      perHourShort: { pl: 'zł/h', uk: 'zł/год', en: 'zł/h', ru: 'zł/ч' },
      everyDay: { pl: 'Codziennie', uk: 'Щодня', en: 'Every day', ru: 'Ежедневно' },
      nowLabel: { pl: 'Teraz', uk: 'Зараз', en: 'Now', ru: 'Сейчас' },
      bestDeal: { pl: 'Najlepsza cena', uk: 'Вигідно', en: 'Best deal', ru: 'Выгодно' },
      pricesEmpty: {
        pl: 'Cennik jest właśnie aktualizowany. Zapytaj administratora.',
        uk: 'Прайс саме оновлюється. Запитайте адміністратора.',
        en: 'The price list is being updated. Please ask the administrator.',
        ru: 'Прайс сейчас обновляется. Спросите администратора.',
      },
      activeNow: {
        pl: 'Teraz obowiązuje: {tariff}',
        uk: 'Зараз діє: {tariff}',
        en: 'Active tariff: {tariff}',
        ru: 'Сейчас действует: {tariff}',
      },
      weekdayTariff: {
        pl: 'Pn – Czw (dni robocze)',
        uk: 'Пн – Чт (будні)',
        en: 'Mon – Thu (weekday)',
        ru: 'Пн – Чт (будни)',
      },
      weekendTariff: {
        pl: 'Pt – Nd (weekend)',
        uk: 'Пт – Нд (вихідні)',
        en: 'Fri – Sun (weekend)',
        ru: 'Пт – Вс (выходные)',
      },
      packagesTitle: {
        pl: 'Pakiety',
        uk: 'Пакети',
        en: 'Packages',
        ru: 'Пакеты',
      },
      perHour: {
        pl: 'zł/godz.',
        uk: 'zł/год',
        en: 'zł/h',
        ru: 'zł/ч',
      },
      liveStreamTitle: {
        pl: 'Transmisja na żywo',
        uk: 'Пряма трансляція',
        en: 'Live Stream',
        ru: 'Прямая трансляция',
      },
      noActiveStream: {
        pl: 'Brak aktywnej transmisji. Podaj adres Twitch lub YouTube w opcjach sceny.',
        uk: 'Зараз немає активної трансляції. Вкажіть Twitch або YouTube URL у налаштуваннях сцени.',
        en: 'No active stream right now. Configure a Twitch or YouTube URL in scene options.',
        ru: 'Сейчас нет активной трансляции. Укажите Twitch или YouTube URL в настройках сцены.',
      },
      twitchSiteOnly: {
        pl: 'Transmisja Twitch jest dostępna tylko na stronie klubu.',
        uk: 'Трансляція Twitch доступна лише на сайті клубу.',
        en: 'Twitch stream is available on the club website.',
        ru: 'Трансляция Twitch доступна только на сайте клуба.',
      },
      announcementTitle: {
        pl: 'Ogłoszenie klubu',
        uk: 'Оголошення клубу',
        en: 'Club Announcement',
        ru: 'Объявление клуба',
      },
      nightMode: {
        pl: 'Tryb nocny',
        uk: 'Нічний режим',
        en: 'Night Mode',
        ru: 'Ночной режим',
      },
      freePcsLabel: {
        pl: 'Wolne PC',
        uk: 'Вільні ПК',
        en: 'Free PCs',
        ru: 'Свободные ПК',
      },
      noPromoSlides: {
        pl: 'Brak aktywnych slajdów promocyjnych',
        uk: 'Немає активних промо-слайдів',
        en: 'No active promo slides',
        ru: 'Нет активных промо-слайдов',
      },
      live: { pl: 'NA ŻYWO', uk: 'НАЖИВО', en: 'LIVE', ru: 'В ЭФИРЕ' },
      severity: {
        info: { pl: 'Info', uk: 'Інфо', en: 'Info', ru: 'Инфо' },
        warn: { pl: 'Uwaga', uk: 'Увага', en: 'Warning', ru: 'Внимание' },
        urgent: { pl: 'Pilne', uk: 'Терміново', en: 'Urgent', ru: 'Срочно' },
      },
      emergencyBadge: {
        pl: 'PILNE OGŁOSZENIE',
        uk: 'ТЕРМІНОВЕ ОГОЛОШЕННЯ',
        en: 'URGENT NOTICE',
        ru: 'СРОЧНОЕ ОБЪЯВЛЕНИЕ',
      },
      untilTime: {
        pl: 'do {time}',
        uk: 'до {time}',
        en: 'until {time}',
        ru: 'до {time}',
      },
      tournamentTitle: {
        pl: 'Turniej',
        uk: 'Турнір',
        en: 'Tournament',
        ru: 'Турнир',
      },
      tournamentNextMatch: {
        pl: 'Następny mecz',
        uk: 'Наступний матч',
        en: 'Next match',
        ru: 'Следующий матч',
      },
      tournamentLiveBadge: {
        pl: 'NA ŻYWO',
        uk: 'В ЕФІРІ',
        en: 'LIVE',
        ru: 'В ЭФИРЕ',
      },
      tournamentStandings: {
        pl: 'Tabela wyników',
        uk: 'Турнірна таблиця',
        en: 'Standings',
        ru: 'Турнирная таблица',
      },
      tournamentBracket: {
        pl: 'Drabinka turniejowa',
        uk: 'Турнірна сітка',
        en: 'Tournament Bracket',
        ru: 'Турнирная сетка',
      },
      tournamentRound: {
        pl: 'Runda {n}',
        uk: 'Раунд {n}',
        en: 'Round {n}',
        ru: 'Раунд {n}',
      },
      tournamentFinal: {
        pl: 'Finał',
        uk: 'Фінал',
        en: 'Final',
        ru: 'Финал',
      },
      tournamentSemifinal: {
        pl: '1/2 finału',
        uk: '1/2 фіналу',
        en: 'Semifinals',
        ru: '1/2 финала',
      },
      tournamentQuarterfinal: {
        pl: '1/4 finału',
        uk: '1/4 фіналу',
        en: 'Quarterfinals',
        ru: '1/4 финала',
      },
      tournamentRoundOf16: {
        pl: '1/8 finału',
        uk: '1/8 фіналу',
        en: 'Round of 16',
        ru: '1/8 финала',
      },
      tournamentPcs: {
        pl: 'Stanowiska',
        uk: 'Ігрові ПК',
        en: 'PCs',
        ru: 'Игровые ПК',
      },
      tournamentTbd: {
        pl: 'TBD',
        uk: 'Очікується',
        en: 'TBD',
        ru: 'Ожидается',
      },
      tournamentPts: {
        pl: 'Pkt',
        uk: 'Очки',
        en: 'Pts',
        ru: 'Очки',
      },
      tournamentNoActive: {
        pl: 'Brak aktywnego turnieju',
        uk: 'Наразі немає активного турніру',
        en: 'No active tournament right now',
        ru: 'Сейчас нет активного турнира',
      },
    },
  },
};

/** Escapes HTML special characters for safe template interpolation. */
export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (ch) => ESC[ch] ?? ch);
}

function isDict(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function lookupPath(root: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => (isDict(node) ? node[key] : undefined), root);
}

function fill(text: unknown, vars?: Record<string, unknown>): string {
  return String(text ?? '').replace(/\{(\w+)\}/g, (m, k) => String(vars?.[k] ?? m));
}

export interface KioskI18n {
  getLang: () => string;
  setLangFromConfig: (raw: unknown) => boolean;
  ui: (path: string, vars?: Record<string, unknown>) => string;
  t: (val: LocalizedValue | unknown, vars?: Record<string, unknown>) => string;
  zoneTitle: (zone: string) => string;
  formatClubTime: (date: Date) => string;
  clubHourMinute: (now?: Date) => { hour: number; minute: number };
  clubDayAndMinute: (now?: Date) => { day: number; hour: number; minute: number };
}

/** Creates localization helpers supporting both `window.VADE_CONFIG` overrides and standalone LAN defaults. */
export function createI18n(siteCfg: VadeSiteConfig, search: string): KioskI18n {
  const configuredLangs = (siteCfg.languages?.list ?? []).filter((l): l is LangOption => Boolean(l && l.code));
  const langs = configuredLangs.length ? configuredLangs : DEFAULT_LANGS;
  const codes = langs.map((l) => l.code);

  const normalizeLangCode = (raw: unknown): string | null => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const base = raw.trim().toLowerCase().split(/[-_]/)[0] ?? '';
    const code = LANG_ALIASES[base] ?? base;
    return codes.includes(code) ? code : null;
  };

  const defaultLang = normalizeLangCode(siteCfg.languages?.default) ?? (codes.includes('pl') ? 'pl' : codes[0] ?? 'pl');
  const urlForcedLang = normalizeLangCode(new URLSearchParams(search).get('lang'));
  let lang = urlForcedLang ?? defaultLang;

  const timeZone = siteCfg.site?.timeZone || 'Europe/Warsaw';

  const getLangInfo = (): LangOption => langs.find((l) => l.code === lang) ?? { code: lang, locale: 'pl-PL' };

  const tr = (value: unknown): unknown => {
    if (!isDict(value)) return value ?? '';
    return value[lang] ?? value[defaultLang] ?? Object.values(value).find((v) => v != null) ?? '';
  };

  const ui = (path: string, vars?: Record<string, unknown>): string => {
    const fromSite = siteCfg.ui ? lookupPath(siteCfg.ui, path) : undefined;
    const raw = fromSite !== undefined ? fromSite : lookupPath(DEFAULT_UI, path);
    return fill(tr(raw ?? path), vars);
  };

  const t = (val: LocalizedValue | unknown, vars?: Record<string, unknown>): string => fill(tr(val), vars);

  const zoneTitle = (zone: string): string => {
    if (!zone) return '';
    const key = zone.trim().toLowerCase();
    const match = (siteCfg.zones ?? []).find((z) =>
      [tr(z.name), z.id].some((v) => v && String(v).trim().toLowerCase() === key),
    );
    return match ? t(match.name) : zone;
  };

  const formatClubTime = (date: Date): string => {
    const info = getLangInfo();
    try {
      return new Intl.DateTimeFormat(info.locale || lang, {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone,
      }).format(date);
    } catch {
      return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    }
  };

  const clubHourMinute = (now: Date = new Date()): { hour: number; minute: number } => {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone,
      }).formatToParts(now);
      return {
        hour: Number(parts.find((p) => p.type === 'hour')?.value),
        minute: Number(parts.find((p) => p.type === 'minute')?.value),
      };
    } catch {
      return { hour: now.getHours(), minute: now.getMinutes() };
    }
  };

  const clubDayAndMinute = (now: Date = new Date()): { day: number; hour: number; minute: number } => {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone,
      }).formatToParts(now);
      const wk = parts.find((p) => p.type === 'weekday')?.value ?? '';
      const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      const hm = clubHourMinute(now);
      return {
        day: dayMap[wk] ?? now.getDay(),
        hour: hm.hour,
        minute: hm.minute,
      };
    } catch {
      return { day: now.getDay(), hour: now.getHours(), minute: now.getMinutes() };
    }
  };

  const setLangFromConfig = (raw: unknown): boolean => {
    if (urlForcedLang || !raw) return false;
    const nextLang = normalizeLangCode(raw);
    if (!nextLang || nextLang === lang) return false;
    lang = nextLang;
    return true;
  };

  return {
    getLang: () => lang,
    setLangFromConfig,
    ui,
    t,
    zoneTitle,
    formatClubTime,
    clubHourMinute,
    clubDayAndMinute,
  };
}
