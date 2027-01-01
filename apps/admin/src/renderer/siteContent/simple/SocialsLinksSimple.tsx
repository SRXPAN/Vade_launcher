import { ArrowDown, ArrowUp, ArrowUpRight, Check, ExternalLink, Gamepad2, Handshake, Link, MapPin, Monitor, MousePointerClick, MoveRight, Phone, Plus, Share2, Trash2, TriangleAlert, Trophy, Utensils, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { LocalizedText, SiteContentLink, SiteContentSocialNetwork } from '@vade/protocol';
import { useI18n, type I18nKey } from '../../i18n';
import { ConfirmDialog } from '../../ui';
import { LINK_ICONS, moveListItem, resolveLocalized, SOCIAL_NETWORKS } from '../helpers';
import { EasyCard, EasyNote, EasyText, type SimpleEditorProps } from './kit';
import {
  addLink,
  cleanTitle,
  hasWords,
  iconMismatch,
  isPost,
  keepPolish,
  linkIcon,
  linkState,
  MAX_LINKS,
  MAX_SOCIALS,
  MAX_TITLE,
  moveSocial,
  networkOf,
  readSocial,
  readTarget,
  showUrl,
  socialKind,
  socialsOf,
  socialText,
  staleButton,
  writeSocial,
  writeTarget,
  type Address,
  type AddressIssue,
} from './socialsLinksModel';
import './socialsLinks.css';

type Net = SiteContentSocialNetwork;

const NAME: Record<Net, string> = { instagram: 'Instagram', tiktok: 'TikTok', telegram: 'Telegram', discord: 'Discord', youtube: 'YouTube', facebook: 'Facebook', whatsapp: 'WhatsApp', viber: 'Viber', x: 'X' };

/** Simple Icons (CC0), the same pictures as on the website: lucide-react has no brand icons. */
const BRAND: Record<Net, string> = {
  instagram: 'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077',
  tiktok: 'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z',
  telegram: 'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z',
  discord: 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z',
  youtube: 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z',
  facebook: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z',
  whatsapp: 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z',
  viber: 'M11.4 0C9.473.028 5.333.344 3.02 2.467 1.302 4.187.696 6.7.633 9.817.57 12.933.488 18.776 6.12 20.36h.003l-.004 2.416s-.037.977.61 1.177c.777.242 1.234-.5 1.98-1.302.407-.44.972-1.084 1.397-1.58 3.85.326 6.812-.416 7.15-.525.776-.252 5.176-.816 5.892-6.657.74-6.02-.36-9.83-2.34-11.546-.596-.55-3.006-2.3-8.375-2.323 0 0-.395-.025-1.037-.017zm.058 1.693c.545-.004.88.017.88.017 4.542.02 6.717 1.388 7.222 1.846 1.675 1.435 2.53 4.868 1.906 9.897v.002c-.604 4.878-4.174 5.184-4.832 5.395-.28.09-2.882.737-6.153.524 0 0-2.436 2.94-3.197 3.704-.12.12-.26.167-.352.144-.13-.033-.166-.188-.165-.414l.02-4.018c-4.762-1.32-4.485-6.292-4.43-8.895.054-2.604.543-4.738 1.996-6.173 1.96-1.773 5.474-2.018 7.11-2.03zm.38 2.602c-.167 0-.303.135-.304.302 0 .167.133.303.3.305 1.624.01 2.946.537 4.028 1.592 1.073 1.046 1.62 2.468 1.633 4.334.002.167.14.3.307.3.166-.002.3-.138.3-.304-.014-1.984-.618-3.596-1.816-4.764-1.19-1.16-2.692-1.753-4.447-1.765zm-3.96.695c-.19-.032-.4.005-.616.117l-.01.002c-.43.247-.816.562-1.146.932-.002.004-.006.004-.008.008-.267.323-.42.638-.46.948-.008.046-.01.093-.007.14 0 .136.022.27.065.4l.013.01c.135.48.473 1.276 1.205 2.604.42.768.903 1.5 1.446 2.186.27.344.56.673.87.984l.132.132c.31.308.64.6.984.87.686.543 1.418 1.027 2.186 1.447 1.328.733 2.126 1.07 2.604 1.206l.01.014c.13.042.265.064.402.063.046.002.092 0 .138-.008.31-.036.627-.19.948-.46.004 0 .003-.002.008-.005.37-.33.683-.72.93-1.148l.003-.01c.225-.432.15-.842-.18-1.12-.004 0-.698-.58-1.037-.83-.36-.255-.73-.492-1.113-.71-.51-.285-1.032-.106-1.248.174l-.447.564c-.23.283-.657.246-.657.246-3.12-.796-3.955-3.955-3.955-3.955s-.037-.426.248-.656l.563-.448c.277-.215.456-.737.17-1.248-.217-.383-.454-.756-.71-1.115-.25-.34-.826-1.033-.83-1.035-.137-.165-.31-.265-.502-.297zm4.49.88c-.158.002-.29.124-.3.282-.01.167.115.312.282.324 1.16.085 2.017.466 2.645 1.15.63.688.93 1.524.906 2.57-.002.168.13.306.3.31.166.003.305-.13.31-.297.025-1.175-.334-2.193-1.067-2.994-.74-.81-1.777-1.253-3.05-1.346h-.024zm.463 1.63c-.16.002-.29.127-.3.287-.008.167.12.31.288.32.523.028.875.175 1.113.422.24.245.388.62.416 1.164.01.167.15.295.318.287.167-.008.295-.15.287-.317-.03-.644-.215-1.178-.58-1.557-.367-.378-.893-.574-1.52-.607h-.018z',
  x: 'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z',
};

const PICTURES: Record<string, { icon: LucideIcon; label: I18nKey }> = {
  phone: { icon: Phone, label: 'ez.socialsLinks.picPhone' },
  utensils: { icon: Utensils, label: 'ez.socialsLinks.picFood' },
  trophy: { icon: Trophy, label: 'ez.socialsLinks.picTrophy' },
  handshake: { icon: Handshake, label: 'ez.socialsLinks.picPartners' },
  'map-pin': { icon: MapPin, label: 'ez.socialsLinks.picPlace' },
  'gamepad-2': { icon: Gamepad2, label: 'ez.socialsLinks.picGames' },
  monitor: { icon: Monitor, label: 'ez.socialsLinks.picPc' },
  link: { icon: Link, label: 'ez.socialsLinks.picLink' },
};
/** Things first, networks after them */
const PICTURE_ORDER = [...LINK_ICONS].sort((a, b) => Number(a in BRAND) - Number(b in BRAND));

const ISSUE: Record<Exclude<AddressIssue, 'empty' | 'other'>, I18nKey> = {
  name: 'ez.socialsLinks.badName',
  noName: 'ez.socialsLinks.badNoName',
  foreign: 'ez.socialsLinks.badForeign',
  invite: 'ez.socialsLinks.badInvite',
  phone: 'ez.socialsLinks.badPhone',
  code: 'ez.socialsLinks.badCode',
  digits: 'ez.socialsLinks.badDigits',
  email: 'ez.socialsLinks.badEmail',
  link: 'ez.socialsLinks.badLink',
  long: 'ez.socialsLinks.badLong',
};

function Picture({ name, size = 24 }: { name: string; size?: number }) {
  const path = BRAND[name as Net];
  if (path)
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
        <path d={path} />
      </svg>
    );
  const Icon = PICTURES[name]?.icon ?? Link;
  return <Icon size={size} aria-hidden="true" />;
}

/**
 * An address typed in the way people know it. Only a correct one is written; while the text is wrong or empty the
 * address from before typing stays in place, and a wrong text waits in the field together with its explanation.
 */
function AddressField({ label, shown, url, hint, network, inputMode, autoFocus, disabled, read, onStart, onWrite, onMove, taken }: { label: string; shown: string; url: string; hint: string; network?: Net; inputMode?: 'tel'; autoFocus?: boolean; disabled: boolean; read: (text: string) => Address; onStart: () => void; onWrite: (url: string | null) => void; onMove?: (url: string, to: Net) => void; taken?: (url: string, by: Net) => string }) {
  const { t } = useI18n();
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const typing = useRef(false);
  /** The text on arrival: typing it back must not rewrite a link that is only spelled differently */
  const first = useRef(shown);
  useEffect(() => {
    if (!typing.current) setText(null);
  }, [url]);
  const start = () => {
    if (typing.current) return;
    typing.current = true;
    first.current = shown;
    onStart();
  };
  const result = text === null || text === first.current ? null : read(text);
  const issue = result?.issue;
  const opens = showUrl(url);
  const name = network ? NAME[network] : '';
  return (
    <div className="ez-socialsLinks-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={`input ez-input${issue && issue !== 'empty' ? ' invalid' : ''}`}
        value={text ?? shown}
        inputMode={inputMode}
        autoFocus={autoFocus}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={issue && issue !== 'empty' ? true : undefined}
        aria-describedby={`${id}-say`}
        onFocus={(e) => {
          start();
          e.target.select();
        }}
        onChange={(e) => {
          start();
          const next = e.target.value;
          setText(next);
          const r = next === first.current ? null : read(next);
          onWrite(r && !r.issue ? r.url : null);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        onBlur={() => {
          typing.current = false;
          if (!issue || issue === 'empty') setText(null);
        }}
      />
      <div id={`${id}-say`} aria-live="polite">
        {result?.issue === 'other' ? (
          <EasyNote tone="warn">
            {t('ez.socialsLinks.badOther', { network: name, other: NAME[result.other] })}{' '}
            {taken?.(result.url, result.other) && t('ez.socialsLinks.willReplace', { url: taken(result.url, result.other) })}
            {onMove && (
              <button
                type="button"
                className="btn ez-socialsLinks-btn"
                onClick={() => {
                  setText(null);
                  onMove(result.url, result.other);
                }}
              >
                <MoveRight size={16} /> {t('ez.socialsLinks.moveTo', { network: NAME[result.other] })}
              </button>
            )}
          </EasyNote>
        ) : issue && issue !== 'empty' ? (
          <EasyNote tone="warn">
            {t(issue === 'foreign' && network && socialKind(network) === 'phone' ? 'ez.socialsLinks.badForeignPhone' : ISSUE[issue as keyof typeof ISSUE], { network: name })}
            {opens && ` ${t('ez.socialsLinks.keeps', { url: opens })}`}
          </EasyNote>
        ) : opens && issue !== 'empty' ? (
          <div className="ez-socialsLinks-opens">
            <Check size={18} aria-hidden="true" />
            <span>{t(url.startsWith('tel:') ? 'ez.socialsLinks.calls' : 'ez.socialsLinks.opens', { url: opens })}</span>
            {!url.startsWith('tel:') && (
              <a className="btn ez-socialsLinks-btn" href={url} target="_blank" rel="noreferrer">
                <ExternalLink size={16} /> {t('ez.socialsLinks.try')}
              </a>
            )}
          </div>
        ) : (
          <div className="ez-socialsLinks-opens is-empty">{issue === 'empty' && opens ? t('ez.socialsLinks.keeps', { url: opens }) : hint}</div>
        )}
      </div>
    </div>
  );
}

/** Everything about one network, right under its tile. */
function SocialPanel({ network, draft, mutate, readOnly, onOpen }: SimpleEditorProps & { network: Net; onOpen: (n: Net | null) => void }) {
  const { t, lang } = useI18n();
  const [removing, setRemoving] = useState<number | null>(null);
  const before = useRef<string | null>(null);
  const entries = socialsOf(draft, network);
  const name = NAME[network];
  const kind = socialKind(network);
  const full = entries.length === 0 && (draft.socials?.length ?? 0) >= MAX_SOCIALS;
  const label = t(kind === 'name' ? 'ez.socialsLinks.askName' : kind === 'phone' ? 'ez.socialsLinks.askPhone' : 'ez.socialsLinks.askInvite', { network: name });
  const hint = t(kind === 'name' ? 'ez.socialsLinks.hintName' : kind === 'phone' ? 'ez.socialsLinks.hintPhone' : 'ez.socialsLinks.hintInvite');
  const stale = staleButton(draft, network);
  const staleLink = draft.links?.[stale];

  if (full) return <EasyNote tone="warn">{t('ez.socialsLinks.full')}</EasyNote>;
  return (
    <>
      {(entries.length ? entries : [{ index: -1, url: '' }]).map(({ url }, nth) => {
        const real = networkOf(url);
        return (
          <div key={nth} className="ez-socialsLinks-entry">
            <AddressField
              network={network}
              label={label}
              hint={hint}
              url={url}
              shown={socialText(network, url)}
              inputMode={kind === 'phone' ? 'tel' : undefined}
              autoFocus={nth === 0 && !readOnly}
              disabled={readOnly}
              read={(text) => readSocial(network, text)}
              onStart={() => (before.current = entries[nth]?.url ?? null)}
              onWrite={(next) => mutate((d) => writeSocial(d, network, nth, next ?? before.current))}
              taken={(link, by) => {
                const there = socialsOf(draft, by).map((s) => showUrl(s.url));
                return there.length === 0 || there.includes(showUrl(link)) ? '' : there[0];
              }}
              onMove={(link, to) => {
                mutate((d) => moveSocial(d, link, to));
                onOpen(to);
              }}
            />
            {real && real !== network && (
              <EasyNote tone="warn">
                {t('ez.socialsLinks.wrongTile', { network: name, other: NAME[real] })}{' '}
                {socialsOf(draft, real).length === 0 && (
                  <button
                    type="button"
                    className="btn ez-socialsLinks-btn"
                    disabled={readOnly}
                    onClick={() => {
                      mutate((d) => moveSocial(d, url, real, { network, nth }));
                      onOpen(real);
                    }}
                  >
                    <MoveRight size={16} /> {t('ez.socialsLinks.moveTo', { network: NAME[real] })}
                  </button>
                )}
              </EasyNote>
            )}
            {real === network && isPost(url) && <EasyNote>{t('ez.socialsLinks.post')}</EasyNote>}
            {entries.length > 0 && (
              <button type="button" className="btn danger ez-socialsLinks-btn" disabled={readOnly} onClick={() => setRemoving(nth)}>
                <Trash2 size={16} /> {t('ez.socialsLinks.removeSocial')}
              </button>
            )}
          </div>
        );
      })}
      {network === 'discord' && <EasyNote>{t('ez.socialsLinks.tipDiscord')}</EasyNote>}
      {network === 'viber' && <EasyNote>{t('ez.socialsLinks.tipViber')}</EasyNote>}
      {staleLink && (
        <EasyNote>
          {t('ez.socialsLinks.stale', { title: resolveLocalized(staleLink.title, lang) || name, url: showUrl(staleLink.url) })}{' '}
          <button
            type="button"
            className="btn ez-socialsLinks-btn"
            disabled={readOnly}
            onClick={() =>
              mutate((d) => {
                const link = d.links?.[stale];
                if (link) writeTarget(link, entries[0].url);
              })
            }
          >
            <Check size={16} /> {t('ez.socialsLinks.staleFix')}
          </button>
        </EasyNote>
      )}
      <button type="button" className="btn ez-socialsLinks-btn" onClick={() => onOpen(null)}>
        <Check size={16} /> {t('ez.socialsLinks.done')}
      </button>
      {removing !== null && (
        <ConfirmDialog
          danger
          title={t('ez.socialsLinks.removeSocial')}
          text={t('ez.socialsLinks.removeSocialAsk', { network: name })}
          confirmLabel={t('ez.socialsLinks.removeYes')}
          onClose={() => setRemoving(null)}
          onConfirm={() => mutate((d) => writeSocial(d, network, removing, null))}
        />
      )}
    </>
  );
}

/** The title inside the picture of the button. While it is empty the title from before typing stays in place. */
function TitleField({ title, disabled, onWrite }: { title: LocalizedText | undefined; disabled: boolean; onWrite: (v: LocalizedText | undefined) => void }) {
  const { t, lang } = useI18n();
  const [held, setHeld] = useState<LocalizedText | null>(null);
  const before = useRef(title);
  return (
    <div
      className="ez-socialsLinks-title"
      onFocusCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) before.current = title;
      }}
      onBlurCapture={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setHeld(null);
        const kept = keepPolish(before.current, title);
        if (kept) onWrite(kept);
      }}
    >
      <EasyText
        label={t('ez.socialsLinks.titleLabel')}
        value={held ?? title}
        maxLength={MAX_TITLE}
        disabled={disabled}
        placeholder={t('ez.socialsLinks.titleExample')}
        onChange={(v) => {
          const next = cleanTitle(before.current, v);
          setHeld(hasWords(next) ? null : next);
          onWrite(hasWords(next) ? next : before.current);
        }}
      />
      {held !== null && hasWords(title) && <span className="ez-small">{t('ez.socialsLinks.titleKeeps', { title: resolveLocalized(title, lang) })}</span>}
    </div>
  );
}

/** One button opened for changes: still the picture of the button, with a field in place of its title. */
function LinkEditor({ link, readOnly, onChange, children }: { link: SiteContentLink; readOnly: boolean; onChange: (fn: (l: SiteContentLink) => void) => void; children: ReactNode }) {
  const { t, lang } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const before = useRef({ url: link.url, type: link.type });
  const icon = linkIcon(link);
  const mismatch = iconMismatch(link);
  const subtitle = resolveLocalized(link.subtitle, lang);
  const state = linkState(link);
  useEffect(() => box.current?.querySelector('input')?.focus(), []);
  return (
    <div className="ez-socialsLinks-editor" ref={box}>
      <div className="ez-socialsLinks-face is-open">
        <span className="ez-socialsLinks-ico">
          <Picture name={icon} />
        </span>
        <div className="ez-socialsLinks-body">
          <TitleField
            title={link.title}
            disabled={readOnly}
            onWrite={(title) =>
              onChange((l) => {
                if (title === undefined) delete l.title;
                else l.title = title;
              })
            }
          />
          {subtitle && <span className="ez-small">{t('ez.socialsLinks.subtitle', { text: subtitle })}</span>}
        </div>
      </div>
      <AddressField
        label={t('ez.socialsLinks.targetLabel')}
        hint={t(state === 'club' ? 'ez.socialsLinks.clubPhone' : 'ez.socialsLinks.hintTarget')}
        url={state === 'ok' ? link.url : ''}
        shown={state === 'ok' ? showUrl(link.url) : ''}
        disabled={readOnly}
        read={readTarget}
        onStart={() => (before.current = { url: link.url, type: link.type })}
        onWrite={(url) =>
          onChange((l) => {
            const { url: oldUrl, type } = before.current;
            l.url = oldUrl;
            if (type) l.type = type;
            else delete l.type;
            if (url !== null) writeTarget(l, url);
          })
        }
      />
      <div className="ez-socialsLinks-field">
        <span className="ez-socialsLinks-label">{t('ez.socialsLinks.picture')}</span>
        <div className="ez-socialsLinks-pics" role="group" aria-label={t('ez.socialsLinks.picture')}>
          {PICTURE_ORDER.map((name) => {
            const label = PICTURES[name] ? t(PICTURES[name].label) : NAME[name as Net];
            return (
              <button key={name} type="button" className={`ez-socialsLinks-pic${icon === name ? ' is-on' : ''}`} aria-pressed={icon === name} aria-label={label} title={label} disabled={readOnly} onClick={() => onChange((l) => (l.icon = name))}>
                <Picture name={name} />
                {icon === name && <Check size={14} className="ez-socialsLinks-tick" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>
      {mismatch && <EasyNote tone="warn">{t('ez.socialsLinks.mismatch', { icon: NAME[mismatch.icon], opens: NAME[mismatch.opens] })}</EasyNote>}
      {children}
    </div>
  );
}

/** The social icons and the buttons of the website, both drawn as guests see them. Small texts, colours and the order of the icons live in the detailed view. */
export function SocialsLinksSimple({ draft, mutate, readOnly }: SimpleEditorProps) {
  const { t, lang } = useI18n();
  const [tile, setTile] = useState<Net | null>(null);
  const links = draft.links ?? [];
  /** Buttons keep their own keys: an open one stays open and focused while it moves */
  const [saved, setKeys] = useState<number[]>(() => links.map((_, i) => i));
  const keys = saved.length === links.length ? saved : links.map((_, i) => i);
  const [open, setOpen] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  /** A new button waits here until it has a title and an address */
  const [fresh, setFresh] = useState<SiteContentLink | null>(null);
  const returnTo = useRef<number | null>(null);
  const titleOf = (l: SiteContentLink) => resolveLocalized(l.title, lang) || t('ez.socialsLinks.noTitle');

  const close = (key: number) => {
    returnTo.current = key;
    setOpen(null);
  };
  const move = (from: number, to: number) => {
    setKeys(moveListItem(keys, from, to));
    mutate((d) => {
      d.links = moveListItem(d.links ?? [], from, to);
    });
  };
  const lacks = fresh && (!hasWords(fresh.title) ? t('ez.socialsLinks.needTitle') : linkState(fresh) !== 'ok' ? t('ez.socialsLinks.needTarget') : null);
  const add = () => {
    if (!fresh || lacks) return;
    const key = Math.max(-1, ...keys) + 1;
    returnTo.current = key;
    setKeys([...keys, key]);
    mutate((d) => void addLink(d, fresh));
    setFresh(null);
  };

  return (
    <div className="ez-stack">
      <EasyCard icon={Share2} title={t('ez.socialsLinks.socials')} help={t('ez.socialsLinks.socialsHelp')}>
        <div className="ez-socialsLinks-wall">
          {SOCIAL_NETWORKS.map((network) => {
            const entries = socialsOf(draft, network);
            const wrong = entries.map((e) => networkOf(e.url)).find((n) => n !== null && n !== network);
            const broken = entries.some((e) => !showUrl(e.url));
            const on = entries.length > 0;
            const warn = Boolean(wrong) || broken;
            const said = socialText(network, entries[0]?.url ?? '');
            return [
              <button key={network} type="button" className={`ez-socialsLinks-tile${on ? ' is-on' : ''}${warn ? ' is-warn' : ''}${tile === network ? ' is-open' : ''}`} aria-expanded={tile === network} onClick={() => setTile(tile === network ? null : network)}>
                <Picture name={network} size={34} />
                <strong>{NAME[network]}</strong>
                <span>
                  {warn ? <TriangleAlert size={14} aria-hidden="true" /> : on ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                  <span>{wrong ? t('ez.socialsLinks.tileWrong', { other: NAME[wrong] }) : broken ? t('ez.socialsLinks.tileBroken') : !on ? t('ez.socialsLinks.tileOff') : entries.length > 1 ? t('ez.socialsLinks.tileMore', { name: said, n: entries.length - 1 }) : said}</span>
                </span>
              </button>,
              tile === network && (
                <div key={`${network}-panel`} className="ez-socialsLinks-panel" role="group" aria-label={NAME[network]}>
                  <SocialPanel network={network} draft={draft} mutate={mutate} readOnly={readOnly} onOpen={setTile} />
                </div>
              ),
            ];
          })}
        </div>
      </EasyCard>

      <EasyCard icon={MousePointerClick} title={t('ez.socialsLinks.links')} help={t('ez.socialsLinks.linksHelp')}>
        {links.length > 0 && (
          <ul className="ez-socialsLinks-list">
            {links.map((link, i) => {
              const key = keys[i];
              const title = titleOf(link);
              const state = linkState(link);
              const warn = state === 'none' || iconMismatch(link) !== null || !hasWords(link.title);
              const subtitle = resolveLocalized(link.subtitle, lang);
              return (
                <li key={key}>
                  {open === key ? (
                    <LinkEditor
                      link={link}
                      readOnly={readOnly}
                      onChange={(fn) =>
                        mutate((d) => {
                          const l = d.links?.[i];
                          if (l) fn(l);
                        })
                      }
                    >
                      <div className="ez-socialsLinks-foot">
                        <button type="button" className="btn primary ez-socialsLinks-btn" onClick={() => close(key)}>
                          <Check size={16} /> {t('ez.socialsLinks.done')}
                        </button>
                        <button type="button" className="btn danger ez-socialsLinks-btn" disabled={readOnly} onClick={() => setRemoving(i)}>
                          <Trash2 size={16} /> {t('ez.socialsLinks.removeLink')}
                        </button>
                      </div>
                    </LinkEditor>
                  ) : (
                    <button
                      type="button"
                      className={`ez-socialsLinks-face${warn ? ' is-warn' : ''}`}
                      onClick={() => setOpen(key)}
                      ref={(el) => {
                        if (el && returnTo.current === key) {
                          returnTo.current = null;
                          el.focus();
                        }
                      }}
                    >
                      <span className="ez-socialsLinks-ico">
                        <Picture name={linkIcon(link)} />
                      </span>
                      <span className="ez-socialsLinks-body">
                        <strong>{title}</strong>
                        {subtitle && <span>{subtitle}</span>}
                        <span className="ez-socialsLinks-to">
                          {warn && <TriangleAlert size={14} aria-hidden="true" />}
                          {state === 'none' ? t('ez.socialsLinks.rowHidden') : state === 'club' ? t('ez.socialsLinks.clubPhone') : t(link.url.startsWith('tel:') ? 'ez.socialsLinks.calls' : 'ez.socialsLinks.opens', { url: showUrl(link.url) })}
                        </span>
                      </span>
                      <ArrowUpRight size={20} aria-hidden="true" />
                    </button>
                  )}
                  <div className="ez-socialsLinks-order">
                    <button type="button" className="btn" disabled={readOnly || i === 0} aria-label={t('ez.socialsLinks.up', { title })} title={t('ez.socialsLinks.up', { title })} onClick={() => move(i, i - 1)}>
                      <ArrowUp size={20} />
                    </button>
                    <button type="button" className="btn" disabled={readOnly || i === links.length - 1} aria-label={t('ez.socialsLinks.down', { title })} title={t('ez.socialsLinks.down', { title })} onClick={() => move(i, i + 1)}>
                      <ArrowDown size={20} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {fresh ? (
          <LinkEditor
            link={fresh}
            readOnly={readOnly}
            onChange={(fn) =>
              setFresh((cur) => {
                if (!cur) return cur;
                const next = structuredClone(cur);
                fn(next);
                return next;
              })
            }
          >
            <div className="ez-socialsLinks-foot">
              <button type="button" className="btn primary ez-socialsLinks-btn" disabled={readOnly || Boolean(lacks)} onClick={add}>
                <Plus size={16} /> {t('ez.socialsLinks.addReady')}
              </button>
              <button type="button" className="btn ez-socialsLinks-btn" onClick={() => setFresh(null)}>
                {t('ez.socialsLinks.addCancel')}
              </button>
              <span className="ez-small" aria-live="polite">
                {lacks ?? t('ez.socialsLinks.notYet')}
              </span>
            </div>
          </LinkEditor>
        ) : links.length >= MAX_LINKS ? (
          <EasyNote tone="warn">{t('ez.socialsLinks.full')}</EasyNote>
        ) : (
          <button
            type="button"
            className="ez-socialsLinks-add"
            disabled={readOnly}
            onClick={() => {
              setOpen(null);
              setFresh({ url: '' });
            }}
          >
            <Plus size={22} aria-hidden="true" /> {t('ez.socialsLinks.addLink')}
          </button>
        )}
      </EasyCard>

      {removing !== null && links[removing] && (
        <ConfirmDialog
          danger
          title={t('ez.socialsLinks.removeLink')}
          text={t('ez.socialsLinks.removeLinkAsk', { title: titleOf(links[removing]) })}
          confirmLabel={t('ez.socialsLinks.removeYes')}
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            setOpen(null);
            setKeys(keys.filter((_, i) => i !== removing));
            mutate((d) => {
              d.links = (d.links ?? []).filter((_, i) => i !== removing);
            });
          }}
        />
      )}
    </div>
  );
}
