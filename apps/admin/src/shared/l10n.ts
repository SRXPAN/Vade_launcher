/**
 * Messages built outside the renderer (dialogs, tray, action results, errors) in the language of the interface.
 * The Ukrainian text in the code is the source: L`Черга ${mode}` is looked up as 'Черга {}'. A missing translation
 * falls back to Ukrainian, so a new message never breaks anything (test/l10n.test.ts lists the missing ones).
 * PC logs are not translated: agents write theirs in Ukrainian, and one log keeps one language.
 */
import type { AppLanguage } from '@vade/protocol';

type Translation = readonly [pl: string, en: string];

let language: () => AppLanguage = () => 'uk';

/** The getter is read for every message: switching the language in the settings needs no restart. */
export function setMessageLanguage(get: () => AppLanguage): void {
  language = get;
}

const fill = (text: string, values: readonly unknown[]): string => {
  let i = 0;
  return text.replace(/\{\}/g, () => String(values[i++]));
};

const translated = (key: string): string | null => {
  const lang = language();
  const row = lang === 'uk' ? undefined : MESSAGES[key];
  return row ? row[lang === 'pl' ? 0 : 1] : null;
};

export function L(parts: TemplateStringsArray, ...values: unknown[]): string {
  return fill(translated(parts.join('{}')) ?? parts.join('{}'), values);
}

/** A ready Ukrainian message from packages/protocol (validators, hardware health, built-in rules), matched against the dictionary. */
export function localizeMessage(message: string): string {
  if (language() === 'uk') return message;
  const exact = translated(message);
  if (exact) return exact;
  for (const key of Object.keys(MESSAGES)) {
    if (!key.includes('{}') || key.replace(/\{\}/g, '').trim().length < 4) continue;
    const m = new RegExp(`^${key.split('{}').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`).exec(message);
    if (m) return fill(translated(key) ?? message, m.slice(1));
  }
  return message;
}

export const MESSAGES: Record<string, Translation> = {
  // actions of rules and the assistant
  'Готові ПК: {}/{}, WoL: {}, TV-сервер: {}, дисплеїв увімк.: {}/{}, попереджень: {}': ['PC gotowe: {}/{}, WoL: {}, serwer TV: {}, ekrany włączone: {}/{}, ostrzeżenia: {}', 'PCs ready: {}/{}, WoL: {}, TV server: {}, displays on: {}/{}, warnings: {}'],
  'Підготовка залу до відкриття': ['Przygotowanie sali do otwarcia', 'Getting the hall ready to open'],
  'Очищено вільних: {}/{} (зайняті {} пропущено), черга: {}, нічна сцена: {}, TV вимк.: {}/{}': ['Wyczyszczono wolne: {}/{} (pominięto zajęte: {}), kolejka: {}, scena nocna: {}, TV wyłączone: {}/{}', 'Free PCs cleaned: {}/{} (occupied skipped: {}), queue: {}, night scene: {}, TVs off: {}/{}'],
  так: ['tak', 'yes'],
  ні: ['nie', 'no'],
  'Усі цільові ПК вже онлайн або без MAC': ['Wszystkie wybrane PC są już online albo nie mają MAC', 'All target PCs are already online or have no MAC'],
  'WoL надіслано: {}/{}': ['Wysłano WoL: {}/{}', 'WoL sent: {}/{}'],
  'Немає вільних онлайн-ПК для очищення': ['Brak wolnych PC online do wyczyszczenia', 'No free online PCs to clean'],
  'Очищено логінів: {}/{}': ['Wyczyszczono logowania: {}/{}', 'Logins cleared: {}/{}'],
  'Немає ПК у розкладі для черги': ['Brak PC w harmonogramie dla kolejki', 'No scheduled PCs for the queue'],
  'Чергу ({}) запущено для {} ПК': ['Kolejka ({}) uruchomiona, liczba PC: {}', 'Queue ({}) started, PCs: {}'],
  'Черга зайнята': ['Kolejka jest zajęta', 'The queue is busy'],
  'TV-сервер працює (порт {})': ['Serwer TV działa (port {})', 'TV server is running (port {})'],
  'TV-сервер не запущено': ['Serwer TV nie działa', 'TV server is not running'],
  'Сцену "{}" не знайдено': ['Nie znaleziono sceny „{}”', 'Scene “{}” not found'],
  'Встановлено сцену "{}" (оновлено екранів: {})': ['Ustawiono scenę „{}” (zmienione ekrany: {})', 'Scene “{}” set (screens updated: {})'],
  'Прострочених банерів немає': ['Brak wygasłych banerów', 'No expired banners'],
  ', опубліковано на сайт': [', opublikowano na stronie', ', published to the website'],
  ', помилка публікації: {}': [', błąd publikacji: {}', ', publishing failed: {}'],
  'Видалено прострочених банерів: {}{}': ['Usunięto wygasłe banery: {}{}', 'Expired banners removed: {}{}'],
  'Немає онлайн дисплей-ПК': ['Brak PC z ekranem online', 'No display PCs online'],
  'Живлення TV ({}): {}/{} ({})': ['Zasilanie TV ({}): {}/{} ({})', 'TV power ({}): {}/{} ({})'],
  'Перезавантаження "{}": SSE={}, дисплей-агент={}': ['Przeładowanie „{}”: SSE={}, agent ekranu={}', 'Reload “{}”: SSE={}, display agent={}'],
  'Не вказано ПК для скріншоту': ['Nie podano PC do zrzutu ekranu', 'No PC given for the screenshot'],
  'Скріншот ПК №{}: {}×{}': ['Zrzut ekranu PC {}: {}×{}', 'Screenshot of PC {}: {}×{}'],
  'Не вказано ПК для перезапуску лаунчера': ['Nie podano PC do restartu launchera', 'No PC given for the launcher restart'],
  'Не вказано ПК для розбору інциденту': ['Nie podano PC do obsługi incydentu', 'No PC given for the incident'],
  'без скріншоту': ['bez zrzutu ekranu', 'no screenshot'],
  'скріншот {}×{}': ['zrzut ekranu {}×{}', 'screenshot {}×{}'],
  'скріншот не вдався ({})': ['zrzut ekranu nieudany ({})', 'screenshot failed ({})'],
  'ПК №{} відновлено ({}, {}: {})': ['PC {} przywrócony ({}, {}: {})', 'PC {} recovered ({}, {}: {})'],
  'Авто-сервіс: помилка під час сесії ({}: {})': ['Auto-serwis: błąd podczas sesji ({}: {})', 'Auto service: error during a session ({}: {})'],
  'Інцидент на ПК №{}': ['Incydent na PC {}', 'Incident on PC {}'],
  '{}; перезапуск {} не допоміг ({}) — виставлено статус «Сервіс»': ['{}; restart {} nie pomógł ({}), ustawiono status „Serwis”', '{}; restarting {} did not help ({}), status set to “Service”'],
  'ПК №{} переведено в «Сервіс» ({}, {} не допоміг)': ['PC {} przełączono na „Serwis” ({}, {} nie pomógł)', 'PC {} moved to “Service” ({}, {} did not help)'],
  'Не вказано ПК для нотатки': ['Nie podano PC do notatki', 'No PC given for the note'],
  'Позначено правилом автоматизації': ['Oznaczone przez regułę automatyzacji', 'Marked by an automation rule'],
  'ПК №{}: нотатку збережено (сервіс={})': ['PC {}: zapisano notatkę (serwis={})', 'PC {}: note saved (service={})'],
  Автоматизація: ['Automatyzacja', 'Automation'],
  'Спрацювало правило': ['Zadziałała reguła', 'A rule fired'],
  'Правило "{}" не знайдено': ['Nie znaleziono reguły „{}”', 'Rule “{}” not found'],
  'Виконання заблоковано: увімкнено глобальний вимикач «Зупинити агента».': ['Wykonanie zablokowane: włączono globalną pauzę reguł.', 'Blocked: the global pause of rules is on.'],
  'Пропущено через cooldown (залишилось ~{} с).': ['Pominięto: przerwa między uruchomieniami (jeszcze ~{} s).', 'Skipped: cooldown (about {} s left).'],
  '[dry-run] Було б виконано {}{}': ['[dry-run] Zostałoby wykonane {}{}', '[dry-run] Would run {}{}'],
  '[dry-run] Заплановано дій: {}': ['[dry-run] Zaplanowane akcje: {}', '[dry-run] Planned actions: {}'],
  'Перевищено ліміт {} дій/хв — виконання зупинено.': ['Przekroczono limit {} akcji/min, wykonanie zatrzymane.', 'Limit of {} actions/min exceeded, stopped.'],
  'Зупинено через ліміт {} дій/хв': ['Zatrzymano: limit {} akcji/min', 'Stopped: limit of {} actions/min'],
  'Без дій': ['Bez akcji', 'No actions'],

  // connection with agents
  "Агент не на зв'язку": ['Brak połączenia z agentem', 'The agent is not connected'],
  'Агент не відповів вчасно': ['Agent nie odpowiedział na czas', 'The agent did not answer in time'],
  'Несумісна версія протоколу агента ({}, потрібна {})': ['Niezgodna wersja protokołu agenta ({}, wymagana {})', 'Incompatible agent protocol version ({}, needs {})'],
  'Агент не підтвердив ключ клубу (можлива підміна)': ['Agent nie potwierdził klucza klubu (możliwe podszycie)', 'The agent did not confirm the club key (possible impostor)'],
  'Помилка агента': ['Błąd agenta', 'Agent error'],
  'Невірний ключ клубу: агент відхилив підключення': ['Zły klucz klubu: agent odrzucił połączenie', 'Wrong club key: the agent refused the connection'],
  'На агенті не налаштовано ключ клубу': ['Na agencie nie ustawiono klucza klubu', 'No club key is set on the agent'],
  "Агент не приймає з'єднання з IP цього ПК (allowFrom)": ['Agent nie przyjmuje połączeń z IP tego PC (allowFrom)', 'The agent does not accept connections from this PC’s IP (allowFrom)'],
  'Немає адреси для Wake-on-LAN': ['Brak adresu dla Wake-on-LAN', 'No address for Wake-on-LAN'],
  'Цей ПК уже в мережі клубу з налаштувань': ['Ten PC jest już w sieci klubu z ustawień', 'This PC is already in the club network from the settings'],
  'IP не оновлено: дві адреси збіглися, перевірте список ПК': ['IP nie zaktualizowano: dwa adresy się powtarzają, sprawdź listę PC', 'IPs not updated: two addresses would be the same, check the PC list'],
  'Агент перестав відповідати': ['Agent przestał odpowiadać', 'The agent stopped answering'],
  "З'єднання з агентом втрачено": ['Utracono połączenie z agentem', 'Connection to the agent was lost'],
  'Агент не запущений (порт закритий)': ['Agent nie działa (port zamknięty)', 'The agent is not running (port closed)'],
  'ПК недоступний у мережі': ['PC jest niedostępny w sieci', 'The PC is unreachable on the network'],
  'ПК не відповідає': ['PC nie odpowiada', 'The PC does not answer'],
  'ПК заброньовано': ['PC jest zarezerwowany', 'The PC is booked'],
  'ПК не знайдено': ['Nie znaleziono PC', 'PC not found'],
  'Операція недоступна для дисплей-ПК': ['Operacja niedostępna dla PC z ekranem', 'Not available for a display PC'],
  'Magic Packet надіслано': ['Wysłano Magic Packet', 'Magic Packet sent'],
  'Завдання {} запущено': ['Uruchomiono zadanie {}', 'Job {} started'],
  Скасовано: ['Anulowano', 'Cancelled'],
  'Немає активного завдання': ['Brak aktywnego zadania', 'No active job'],
  'Команду надіслано': ['Wysłano polecenie', 'Command sent'],
  'Немає запланованої дії': ['Brak zaplanowanej akcji', 'Nothing is scheduled'],
  'Некоректна MAC-адреса: {}': ['Nieprawidłowy adres MAC: {}', 'Invalid MAC address: {}'],
  'Некоректна підмережа: {}': ['Nieprawidłowa podsieć: {}', 'Invalid subnet: {}'],

  // agent package and updates
  'Пакет агента не знайдено ({}). Зберіть його командою: npm run build:agent': ['Nie znaleziono pakietu agenta ({}). Zbuduj go poleceniem: npm run build:agent', 'Agent package not found ({}). Build it with: npm run build:agent'],
  'Куди зберегти пакет агента': ['Gdzie zapisać pakiet agenta', 'Where to save the agent package'],
  'Vade Agent — встановлення на ігровий ПК': ['Vade Agent: instalacja na PC do gier', 'Vade Agent: installing on a gaming PC'],
  '1. Скопіюйте цю папку на ігровий ПК (або запустіть з флешки / мережевої папки).': ['1. Skopiuj ten folder na PC do gier (albo uruchom z pendrive’a / folderu sieciowego).', '1. Copy this folder to the gaming PC (or run it from a USB stick / network folder).'],
  '2. Двічі клацніть install.cmd і підтвердьте права адміністратора.': ['2. Kliknij dwukrotnie install.cmd i potwierdź uprawnienia administratora.', '2. Double-click install.cmd and confirm administrator rights.'],
  '3. В адмін-панелі ПК стане Online. Виберіть його і виконайте «Вхід SteamCMD» (один раз).': ['3. W panelu PC przejdzie w stan Online. Wybierz go i wykonaj „Logowanie SteamCMD” (jeden raz).', '3. The PC turns Online in the admin panel. Select it and run “SteamCMD login” (once).'],
  'УВАГА: agent.json містить ключ клубу. Не залишайте цю папку на ігрових ПК': ['UWAGA: agent.json zawiera klucz klubu. Nie zostawiaj tego folderu na PC do gier', 'NOTE: agent.json contains the club key. Do not leave this folder on gaming PCs'],
  'і не передавайте стороннім — з ключем можна керувати всіма ПК клубу.': ['i nie przekazuj go obcym: z kluczem można sterować wszystkimi PC klubu.', 'and do not share it: the key controls every PC of the club.'],
  'Видалення: C:\\Program Files\\VadeAgent\\uninstall.cmd': ['Odinstalowanie: C:\\Program Files\\VadeAgent\\uninstall.cmd', 'Uninstall: C:\\Program Files\\VadeAgent\\uninstall.cmd'],
  'Зберегти інсталятор агента для цього клубу (.zip)': ['Zapisz instalator agenta dla tego klubu (.zip)', 'Save the agent installer for this club (.zip)'],
  'ZIP архів': ['Archiwum ZIP', 'ZIP archive'],
  "Відсутній обов'язковий файл у пакеті агента: {}": ['Brak wymaganego pliku w pakiecie agenta: {}', 'A required file is missing from the agent package: {}'],
  'Vade Agent — готова флешка інсталятора для клубу': ['Vade Agent: gotowy pendrive z instalatorem dla klubu', 'Vade Agent: ready installer USB stick for the club'],
  '1. Розпакуйте вміст цього архіву на флешку або скопіюйте на ігровий ПК.': ['1. Rozpakuj zawartość archiwum na pendrive albo skopiuj na PC do gier.', '1. Unpack this archive to a USB stick or copy it to the gaming PC.'],
  '2. Двічі клацніть install.cmd (підтвердіть права адміністратора).': ['2. Kliknij dwukrotnie install.cmd (potwierdź uprawnienia administratora).', '2. Double-click install.cmd (confirm administrator rights).'],
  '   Усі налаштування (clubKey, порт, IP адмін-ПК) зчитаються автоматично з preconfig.json.': ['   Wszystkie ustawienia (clubKey, port, IP PC administratora) wczytają się z preconfig.json.', '   All settings (clubKey, port, admin PC IP) are read from preconfig.json.'],
  '3. У Vade Launcher ПК стане Online → виконайте для нього «Вхід SteamCMD».': ['3. W Vade Launcher PC przejdzie w stan Online → wykonaj dla niego „Logowanie SteamCMD”.', '3. The PC turns Online in Vade Launcher → run “SteamCMD login” for it.'],
  'Адмін-ПК (allowFrom): {}': ['PC administratora (allowFrom): {}', 'Admin PC (allowFrom): {}'],
  'будь-який у підмережі': ['dowolny w podsieci', 'any in the subnet'],
  'УВАГА: preconfig.json містить секретний ключ клубу. Видаліть архів/папку після встановлення.': ['UWAGA: preconfig.json zawiera tajny klucz klubu. Usuń archiwum/folder po instalacji.', 'NOTE: preconfig.json contains the secret club key. Delete the archive/folder after installing.'],
  'не вдалося визначити версію — це точно VadeAgent.exe?': ['nie udało się ustalić wersji, czy to na pewno VadeAgent.exe?', 'could not read the version, is this really VadeAgent.exe?'],
  'Це не .exe файл': ['To nie jest plik .exe', 'This is not an .exe file'],
  'Оновлення агентів уже триває': ['Aktualizacja agentów już trwa', 'The agents are already being updated'],
  'не в мережі': ['offline', 'offline'],
  'вже {}': ['już {}', 'already {}'],
  'невідома адреса адмін-ПК для цього агента': ['nieznany adres PC administratora dla tego agenta', 'the admin PC address for this agent is unknown'],
  'завантаження і перевірка sha256…': ['pobieranie i sprawdzanie sha256…', 'downloading and checking sha256…'],
  'перезапуск служби…': ['restart usługi…', 'restarting the service…'],
  скасовано: ['anulowano', 'cancelled'],
  'служба не перезапустилась': ['usługa nie uruchomiła się ponownie', 'the service did not restart'],
  'відкат: працює {} (нова версія не стартувала)': ['wycofano: działa {} (nowa wersja nie wystartowała)', 'rolled back: {} is running (the new version did not start)'],
  "не повернувся на зв'язок за {} хв": ['brak powrotu połączenia przez {} min', 'did not reconnect within {} min'],
  'Файл агента не знайдено': ['Nie znaleziono pliku agenta', 'Agent file not found'],
  'Виберіть VadeAgent.exe': ['Wybierz VadeAgent.exe', 'Choose VadeAgent.exe'],

  // backups and diagnostics
  "У резервній копії відсутній обов'язковий файл: {}": ['W kopii zapasowej brakuje wymaganego pliku: {}', 'A required file is missing from the backup: {}'],
  'Пошкоджений JSON у файлі {}: {}': ['Uszkodzony JSON w pliku {}: {}', 'Broken JSON in {}: {}'],
  'Експортувати резервну копію конфігурації (.zip)': ['Eksportuj kopię zapasową konfiguracji (.zip)', 'Export a configuration backup (.zip)'],
  'Невірний формат резервної копії (очікується vade-backup v1)': ['Zły format kopii zapasowej (oczekiwano vade-backup v1)', 'Wrong backup format (vade-backup v1 expected)'],
  'Некоректний файл settings.json у резервній копії': ['Nieprawidłowy plik settings.json w kopii zapasowej', 'Invalid settings.json in the backup'],
  'Порожній файл club.key у резервній копії': ['Pusty plik club.key w kopii zapasowej', 'Empty club.key in the backup'],
  'Невідповідність ключа клубу між settings.json та club.key': ['Klucz klubu w settings.json i club.key jest różny', 'The club key in settings.json and club.key does not match'],
  'Ключ клубу (security.clubKey) у резервній копії відсутній або закороткий (< 16 символів)': ['Klucz klubu (security.clubKey) w kopii zapasowej jest pusty albo za krótki (< 16 znaków)', 'The club key (security.clubKey) in the backup is missing or too short (< 16 characters)'],
  'Некоректний файл pcs.json у резервній копії (очікується масив)': ['Nieprawidłowy plik pcs.json w kopii zapasowej (oczekiwano tablicy)', 'Invalid pcs.json in the backup (an array is expected)'],
  'Некоректний запис ПК у pcs.json (потрібен додатний цілий id)': ['Nieprawidłowy wpis PC w pcs.json (wymagane dodatnie całkowite id)', 'Invalid PC entry in pcs.json (a positive integer id is required)'],
  'Дублікат id ПК ({}) у pcs.json': ['Powtórzone id PC ({}) w pcs.json', 'Duplicate PC id ({}) in pcs.json'],
  "Некоректне ім'я файлу ресурсу TV у резервній копії: {}": ['Nieprawidłowa nazwa pliku TV w kopii zapasowej: {}', 'Invalid TV file name in the backup: {}'],
  'Некоректний файл tv-config.json у резервній копії': ['Nieprawidłowy plik tv-config.json w kopii zapasowej', 'Invalid tv-config.json in the backup'],
  'Некоректний файл site_content.json у резервній копії': ['Nieprawidłowy plik site_content.json w kopii zapasowej', 'Invalid site_content.json in the backup'],
  'Розмір site_content.json у резервній копії перевищує ліміт 64 КБ': ['Plik site_content.json w kopii zapasowej przekracza limit 64 KB', 'site_content.json in the backup is over the 64 KB limit'],
  'Некоректний файл tournaments.json у резервній копії': ['Nieprawidłowy plik tournaments.json w kopii zapasowej', 'Invalid tournaments.json in the backup'],
  'Некоректний файл rules.json у резервній копії': ['Nieprawidłowy plik rules.json w kopii zapasowej', 'Invalid rules.json in the backup'],
  'Імпортувати резервну копію конфігурації (.zip)': ['Importuj kopię zapasową konfiguracji (.zip)', 'Import a configuration backup (.zip)'],
  'Не вказано папку для резервного копіювання': ['Nie podano folderu kopii zapasowych', 'No backup folder is set'],
  'Резервне копіювання вже виконується': ['Kopia zapasowa jest już tworzona', 'A backup is already running'],
  'Не вдалося створити резервну копію': ['Nie udało się utworzyć kopii zapasowej', 'Could not create the backup'],
  'Папка для автобекапів': ['Folder automatycznych kopii', 'Folder for automatic backups'],
  '(порожньо)': ['(puste)', '(empty)'],
  'Зберегти діагностику (.zip)': ['Zapisz diagnostykę (.zip)', 'Save diagnostics (.zip)'],

  // deploying commands and files
  'Розсилка вже виконується': ['Wysyłanie już trwa', 'A rollout is already running'],
  'виконання…': ['wykonywanie…', 'running…'],
  'таймаут ({} мс)': ['przekroczony czas ({} ms)', 'timed out ({} ms)'],
  'код {}': ['kod {}', 'code {}'],
  'код {}: {}': ['kod {}: {}', 'code {}: {}'],
  'код 0 ({} мс)': ['kod 0 ({} ms)', 'code 0 ({} ms)'],
  'Локальний файл не знайдено': ['Nie znaleziono pliku lokalnego', 'Local file not found'],
  'невідома адреса адмін-ПК': ['nieznany adres PC administratora', 'the admin PC address is unknown'],
  'завантаження…': ['pobieranie…', 'downloading…'],
  таймаут: ['przekroczony czas', 'timed out'],
  'Виберіть файл для роздачі на ПК': ['Wybierz plik do wysłania na PC', 'Choose a file to send to the PCs'],

  // window, tray, files, map
  'Vade Launcher — помилка запуску': ['Vade Launcher: błąd uruchamiania', 'Vade Launcher: startup error'],
  'Експортувати карту клубу': ['Eksportuj mapę klubu', 'Export the club map'],
  'Імпортувати карту клубу': ['Importuj mapę klubu', 'Import a club map'],
  'Некоректний файл карти: {}': ['Nieprawidłowy plik mapy: {}', 'Invalid map file: {}'],
  'Невідома дія {}': ['Nieznana akcja {}', 'Unknown action {}'],
  'Невірний PIN-код адміністратора': ['Zły PIN administratora', 'Wrong administrator PIN'],
  'Є незбережені зміни. Перезавантажити вікно і втратити їх?': ['Są niezapisane zmiany. Przeładować okno i je stracić?', 'There are unsaved changes. Reload the window and lose them?'],
  Залишитися: ['Zostań', 'Stay'],
  Перезавантажити: ['Przeładuj', 'Reload'],
  'Vade Launcher працює у фоні': ['Vade Launcher działa w tle', 'Vade Launcher is running in the background'],
  'Нічний Wake-on-LAN і моніторинг активні. Вихід — через меню значка в треї.': ['Nocny Wake-on-LAN i monitoring działają. Wyjście: menu ikony w zasobniku.', 'Night Wake-on-LAN and monitoring stay on. To quit, use the tray icon menu.'],
  'Відкрити Vade Launcher': ['Otwórz Vade Launcher', 'Open Vade Launcher'],
  'Вийти (нічний WoL зупиниться)': ['Zakończ (nocny WoL przestanie działać)', 'Quit (night WoL stops)'],

  // maintenance queue
  'Черга вже виконується': ['Kolejka już działa', 'The queue is already running'],
  заброньовано: ['zarezerwowany', 'booked'],
  'Wake-on-LAN, чекаю підключення…': ['Wake-on-LAN, czekam na połączenie…', 'Wake-on-LAN, waiting for the connection…'],
  'не підключився за {} хв після WoL': ['nie połączył się w {} min po WoL', 'did not connect within {} min after WoL'],
  'на ПК вже йде завдання — чекаю': ['na PC trwa już zadanie, czekam', 'a job is already running on the PC, waiting'],
  'на ПК вже виконувалось завдання': ['na PC trwało już zadanie', 'a job was already running on the PC'],
  'зайнятий гравцем': ['zajęty przez gracza', 'a player is using it'],
  'обслуговування…': ['konserwacja…', 'maintenance…'],
  'скасовано (завдання на ПК продовжується)': ['anulowano (zadanie na PC trwa dalej)', 'cancelled (the job on the PC goes on)'],
  'не завершилось вчасно': ['nie zakończyło się na czas', 'did not finish in time'],
  'завершено з помилками: {}': ['zakończono z błędami: {}', 'finished with errors: {}'],
  'завдання скасовано на ПК': ['zadanie anulowano na PC', 'the job was cancelled on the PC'],
  ' за {} хв': [' w {} min', ' in {} min'],

  // website, media, TV
  'Токен передається лише через https:// (http — тільки для localhost)': ['Token jest wysyłany tylko przez https:// (http tylko dla localhost)', 'The token is sent only over https:// (http is for localhost only)'],
  'insecure_url: токен передається лише через https:// (http — тільки для localhost)': ['insecure_url: token jest wysyłany tylko przez https:// (http tylko dla localhost)', 'insecure_url: the token is sent only over https:// (http is for localhost only)'],
  'Непідтримуваний або пошкоджений файл{}': ['Nieobsługiwany albo uszkodzony plik{}', 'Unsupported or broken file{}'],
  'Файл перевищує ліміт {} МБ': ['Plik przekracza limit {} MB', 'The file is over the {} MB limit'],
  'URL сайту не вказано або некоректний': ['Adres strony jest pusty albo nieprawidłowy', 'The website URL is missing or invalid'],
  'сайт не відповів вчасно': ['strona nie odpowiedziała na czas', 'the website did not answer in time'],
  'Не є файлом': ['To nie jest plik', 'Not a file'],
  'Файл перевищує максимальний ліміт 30 МБ': ['Plik przekracza maksymalny limit 30 MB', 'The file is over the 30 MB limit'],
  'Некоректний ключ медіафайлу': ['Nieprawidłowy klucz pliku', 'Invalid media file key'],
  'Не вдалося завантажити контент із сайту': ['Nie udało się pobrać treści ze strony', 'Could not download the website content'],
  'Сайт недоступний': ['Strona jest niedostępna', 'The website is unavailable'],
  'Спершу завантажте контент із сайту: публікація замінює весь контент сайту': ['Najpierw pobierz treści ze strony: publikacja zastępuje całą treść strony', 'Download the website content first: publishing replaces all of it'],
  'Некоректний контент сайту': ['Nieprawidłowe treści strony', 'Invalid website content'],
  'Розмір контенту ({} КБ) перевищує ліміт {} КБ': ['Rozmiar treści ({} KB) przekracza limit {} KB', 'The content size ({} KB) is over the {} KB limit'],
  'Некоректна відповідь сайту': ['Nieprawidłowa odpowiedź strony', 'Invalid answer from the website'],
  'Некоректний ідентифікатор версії': ['Nieprawidłowy identyfikator wersji', 'Invalid version id'],
  'Некоректна JSON-відповідь сайту': ['Nieprawidłowa odpowiedź JSON strony', 'Invalid JSON answer from the website'],
  'сайт не відповів за {} с': ['strona nie odpowiedziała przez {} s', 'the website did not answer within {} s'],
  'сайт не відповів за 10 с': ['strona nie odpowiedziała przez 10 s', 'the website did not answer within 10 s'],
  'Некоректний формат контенту сайту': ['Nieprawidłowy format treści strony', 'Invalid website content format'],
  'Розмір контенту сайту ({} КБ) перевищує ліміт {} КБ': ['Rozmiar treści strony ({} KB) przekracza limit {} KB', 'The website content size ({} KB) is over the {} KB limit'],
  'URL має починатися з https://': ['Adres musi zaczynać się od https://', 'The URL must start with https://'],
  'Виберіть відео-банер (MP4 / WebM)': ['Wybierz baner wideo (MP4 / WebM)', 'Choose a video banner (MP4 / WebM)'],
  'Завантажити медіа в R2': ['Wyślij pliki do R2', 'Upload media to R2'],
  'Екран зараз не підключений по LAN': ['Ekran nie jest teraz połączony przez LAN', 'The screen is not connected over LAN now'],
  'Введіть текст оголошення': ['Wpisz treść ogłoszenia', 'Enter the announcement text'],

  // settings, PCs, PIN
  'Некоректний час старту (HH:MM).': ['Nieprawidłowa godzina startu (HH:MM).', 'Invalid start time (HH:MM).'],
  'Некоректна підмережа (наприклад 192.168.1.0/24).': ['Nieprawidłowa podsieć (na przykład 192.168.1.0/24).', 'Invalid subnet (for example 192.168.1.0/24).'],
  'Адреса хмарного мосту має починатися з https:// (до 300 символів).': ['Adres mostu w chmurze musi zaczynać się od https:// (do 300 znaków).', 'The cloud relay address must start with https:// (up to 300 characters).'],
  'Через хмарний міст оновлення недоступне — потрібен прямий зв\'язок': ['Przez most w chmurze aktualizacja jest niedostępna, potrzebne jest bezpośrednie połączenie', 'The update is not available through the cloud relay: a direct connection is needed'],
  'Через хмарний міст передача файлів недоступна — потрібен прямий зв\'язок': ['Przez most w chmurze wysyłanie plików jest niedostępne, potrzebne jest bezpośrednie połączenie', 'File transfer is not available through the cloud relay: a direct connection is needed'],
  'Некоректна broadcast-адреса.': ['Nieprawidłowy adres broadcast.', 'Invalid broadcast address.'],
  'Шлях до Steam має бути повним, наприклад C:\\Program Files (x86)\\Steam.': ['Ścieżka do Steam musi być pełna, na przykład C:\\Program Files (x86)\\Steam.', 'The Steam path must be absolute, for example C:\\Program Files (x86)\\Steam.'],
  'Шлях до SteamCMD має бути повним, наприклад C:\\steamcmd.': ['Ścieżka do SteamCMD musi być pełna, na przykład C:\\steamcmd.', 'The SteamCMD path must be absolute, for example C:\\steamcmd.'],
  'Ключ клубу закороткий (мінімум 16 символів).': ['Klucz klubu jest za krótki (minimum 16 znaków).', 'The club key is too short (16 characters at least).'],
  'Вкажіть Webhook URL або вимкніть синхронізацію з сайтом.': ['Podaj Webhook URL albo wyłącz synchronizację ze stroną.', 'Set the Webhook URL or turn the website sync off.'],
  'Webhook URL має бути повною адресою: https://…': ['Webhook URL musi być pełnym adresem: https://…', 'The Webhook URL must be a full address: https://…'],
  'Невірний поточний PIN-код': ['Zły obecny PIN', 'Wrong current PIN'],
  'Невірний PIN-код': ['Zły PIN', 'Wrong PIN'],
  'PIN має містити від 4 до 32 символів': ['PIN musi mieć od 4 do 32 znaków', 'The PIN must be 4 to 32 characters long'],
  'Потрібен режим «Власник» (введіть PIN-код)': ['Wymagany tryb „Właściciel” (wpisz PIN)', 'Owner mode is required (enter the PIN)'],
  'Номер ПК має бути цілим числом 1–999.': ['Numer PC musi być liczbą całkowitą 1–999.', 'The PC number must be an integer from 1 to 999.'],
  'ПК №{} уже існує.': ['PC {} już istnieje.', 'PC {} already exists.'],
  'Некоректна IP-адреса.': ['Nieprawidłowy adres IP.', 'Invalid IP address.'],
  'IP {} уже використовується іншим ПК.': ['Adres IP {} jest już używany przez inny PC.', 'IP {} is already used by another PC.'],
  'Некоректна MAC-адреса (формат aa:bb:cc:dd:ee:ff).': ['Nieprawidłowy adres MAC (format aa:bb:cc:dd:ee:ff).', 'Invalid MAC address (format aa:bb:cc:dd:ee:ff).'],
  'Ця MAC-адреса вже належить іншому ПК.': ['Ten adres MAC należy już do innego PC.', 'This MAC address already belongs to another PC.'],
  'Вкажіть зону.': ['Podaj strefę.', 'Set the zone.'],

  // hardware health
  'RAM {} ГБ (норма ≥ {} ГБ)': ['RAM {} GB (norma ≥ {} GB)', 'RAM {} GB (should be ≥ {} GB)'],
  'Монітор {} Гц (норма ≥ {} Гц)': ['Monitor {} Hz (norma ≥ {} Hz)', 'Monitor {} Hz (should be ≥ {} Hz)'],
  'GPU {}°C (поріг {}°C)': ['GPU {}°C (próg {}°C)', 'GPU {}°C (limit {}°C)'],
  'SSD {} знос {}%': ['SSD {} zużycie {}%', 'SSD {} wear {}%'],

  // built-in rules
  'Відкрити зал за 10 хв до відкриття': ['Przygotuj salę 10 min przed otwarciem', 'Open the hall 10 min before opening time'],
  'WoL, перевірка здоровʼя, старт TV-сервера, сцена «День», підрахунок готових ПК.': ['WoL, sprawdzenie stanu, start serwera TV, scena „Dzień”, liczba gotowych PC.', 'WoL, health check, TV server start, the “Day” scene, count of ready PCs.'],
  'Закрити зал': ['Zamknij salę', 'Close the hall'],
  'Очистити вільні ПК, запустити нічну чергу оновлень, перемкнути TV на «Ніч» і вимкнути дисплеї.': ['Wyczyść wolne PC, uruchom nocną kolejkę aktualizacji, przełącz TV na „Noc” i wyłącz ekrany.', 'Clean free PCs, start the night update queue, switch the TVs to “Night” and turn the displays off.'],
  'Прибрати прострочені банери і опублікувати': ['Usuń wygasłe banery i opublikuj', 'Remove expired banners and publish'],
  'Видаляє прострочені слайди TV за розкладом і публікує оновлення на сайт.': ['Usuwa wygasłe slajdy TV według harmonogramu i publikuje zmiany na stronie.', 'Removes expired TV slides on schedule and publishes the change to the website.'],
  'Розбір інциденту на ПК під час сесії': ['Obsługa incydentu na PC podczas sesji', 'Incident on a PC during a session'],
  'Скріншот → перезапуск Steam або Riot → якщо не допомогло: статус «сервіс», нотатка зміни та сповіщення.': ['Zrzut ekranu → restart Steam lub Riot → jeśli nie pomogło: status „serwis”, notatka zmiany i powiadomienie.', 'Screenshot → restart Steam or Riot → if that did not help: “service” status, a shift note and an alert.'],
  'TV-екран офлайн понад 5 хв': ['Ekran TV offline ponad 5 min', 'A TV screen is offline for over 5 min'],
  'Перезавантажує екран через screen.reload та надсилає сповіщення адміністратору.': ['Przeładowuje ekran (screen.reload) i wysyła powiadomienie administratorowi.', 'Reloads the screen (screen.reload) and alerts the administrator.'],
  'TV-екран офлайн': ['Ekran TV offline', 'A TV screen is offline'],
  'Екран {{screenId}} був офлайн понад 5 хв — виконано перезавантаження.': ['Ekran {{screenId}} był offline ponad 5 min, został przeładowany.', 'Screen {{screenId}} was offline for over 5 min and has been reloaded.'],
  'Авто-сервіс: помилка під час сесії': ['Auto-serwis: błąd podczas sesji', 'Auto service: error during a session'],

  // tournaments
  'Некоректні дані турніру': ['Nieprawidłowe dane turnieju', 'Invalid tournament data'],
  'Турнір не знайдено': ['Nie znaleziono turnieju', 'Tournament not found'],
  'Спочатку завершіть активний турнір "{}"': ['Najpierw zakończ aktywny turniej „{}”', 'Finish the running tournament “{}” first'],
  '{}{} — початок за {} хв': ['{}{}: start za {} min', '{}{}: starts in {} min'],
  'Турнір VADE': ['Turniej VADE', 'VADE tournament'],

  // updates of the launcher
  'Знайдено версію {}': ['Znaleziono wersję {}', 'Version {} found'],
  'Встановлено найновішу версію': ['Masz najnowszą wersję', 'You have the latest version'],
  'Готово до встановлення: v{}': ['Gotowe do instalacji: v{}', 'Ready to install: v{}'],
  'Помилка перевірки оновлень': ['Błąd sprawdzania aktualizacji', 'Could not check for updates'],
  'Автооновлення доступне лише у зібраній версії застосунку': ['Automatyczne aktualizacje działają tylko w zbudowanej wersji aplikacji', 'Automatic updates work only in the packaged app'],
  'Недоступно в режимі розробки': ['Niedostępne w trybie deweloperskim', 'Not available in development mode'],
  'Оновлення ще не завантажено': ['Aktualizacja nie jest jeszcze pobrana', 'The update is not downloaded yet'],
};
