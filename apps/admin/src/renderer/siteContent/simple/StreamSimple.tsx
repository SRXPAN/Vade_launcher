import { ArrowUpRight, Check, CircleStop, Clock1, Clock2, Clock3, Clock5, Clock8, Link2, LoaderCircle, Radio, RadioOff, Timer, Type } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useI18n, type I18nKey } from '../../i18n';
import { EasyCard, EasyChoice, EasyNote, EasyText, type SimpleEditorProps } from './kit';
import { clubTime, hasTitle, patchStream, readStreamLink, readyTitle, STREAM_HOURS, streamState, timeLeft, type StreamLink, type StreamLinkProblem } from './streamModel';
import './stream.css';

const CLOCKS = { 1: Clock1, 2: Clock2, 3: Clock3, 5: Clock5, 8: Clock8 } as const;
const PROBLEMS: Record<StreamLinkProblem, I18nKey> = {
  notLink: 'ez.stream.badNotLink',
  otherSite: 'ez.stream.badOtherSite',
  recording: 'ez.stream.badRecording',
  profile: 'ez.stream.badProfile',
  noChannel: 'ez.stream.badNoChannel',
  noVideo: 'ez.stream.badNoVideo',
};
const SITES: Record<Extract<StreamLink, { state: 'ok' }>['site'], I18nKey> = {
  twitch: 'ez.stream.isTwitch',
  youtube: 'ez.stream.isYoutube',
  youtubeLive: 'ez.stream.isYoutubeLive',
};

/** One big "on air / not on air" state with the button that changes it. Everything else only prepares that button. */
export function StreamSimple({ draft, mutate, readOnly, onSetLive, liveBusy = false }: SimpleEditorProps & { onSetLive: (active: boolean, hours: number) => void; liveBusy?: boolean }) {
  const { t, locale } = useI18n();
  const fieldId = useId();
  const whyId = useId();
  const stream = draft.liveStream;
  const savedUrl = stream?.url ?? '';
  const [text, setText] = useState(savedUrl);
  const [hours, setHours] = useState('3');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  // a new switch-off time is counted from this moment, not from the last tick
  useEffect(() => setNow(Date.now()), [stream?.autoOffAt]);
  useEffect(() => {
    // the content was reloaded or undone; typing keeps its own text, because it already means the same link
    setText((cur) => {
      const link = readStreamLink(cur);
      return link.state === 'ok' && link.url === savedUrl ? cur : savedUrl;
    });
  }, [savedUrl]);

  const { onAir, offAt } = streamState(stream, now);
  const link = readStreamLink(text);
  const saved = readStreamLink(savedUrl);
  // "We are live" sends the draft, so the link on the screen must be the one in the draft
  const ready = link.state === 'ok' && saved.state === 'ok' && link.url === saved.url;
  const linkText = (l: StreamLink) => (l.state === 'ok' ? t(SITES[l.site], { name: l.name }) : savedUrl);
  const type = (v: string) => {
    setText(v);
    const next = readStreamLink(v);
    if (next.state === 'ok' && next.url !== savedUrl) mutate((d) => patchStream(d, { url: next.url }));
  };

  const plural = new Intl.PluralRules(locale);
  const hourWord = (h: number) => {
    const form = plural.select(h);
    return t(form === 'one' ? 'ez.stream.hourOne' : form === 'few' ? 'ez.stream.hourFew' : 'ez.stream.hourMany', { h });
  };
  const endsAt = (h: number) => clubTime(now + h * 3_600_000);
  const left = offAt === null ? null : timeLeft(offAt, now);
  const hourChoice = (
    <EasyChoice
      label={t('ez.stream.hoursTitle')}
      value={hours}
      disabled={readOnly || liveBusy}
      onChange={setHours}
      options={STREAM_HOURS.map((h) => ({ value: String(h), icon: CLOCKS[h], title: hourWord(h), help: t('ez.stream.until', { time: endsAt(h) }) }))}
    />
  );
  const blocked = readOnly ? t('ez.stream.whyLocked') : link.state === 'empty' ? t('ez.stream.whyEmpty') : !ready ? t('ez.stream.whyBad') : null;

  return (
    <div className="ez-stack">
      <section className={`ez-stream-state${onAir ? ' is-on' : ''}`}>
        <span className="ez-stream-state-ico" aria-hidden="true">
          {onAir ? <Radio size={38} /> : <RadioOff size={38} />}
        </span>
        <div className="ez-stream-state-text">
          <h3 role="status">{t(onAir ? 'ez.stream.on' : 'ez.stream.off')}</h3>
          {onAir ? (
            <>
              <p>
                {left && offAt !== null
                  ? `${t('ez.stream.endsAt', { time: clubTime(offAt) })} ${left.h > 0 ? t('ez.stream.leftHours', { h: left.h, m: left.m }) : t('ez.stream.leftMinutes', { m: left.m })}`
                  : t('ez.stream.noEnd')}
              </p>
              <p className="ez-stream-what">{linkText(saved)}</p>
            </>
          ) : (
            <p>{stream?.active && offAt !== null ? t('ez.stream.endedAt', { time: clubTime(offAt) }) : t('ez.stream.offHelp')}</p>
          )}
        </div>
        {onAir && (
          <button type="button" className="ez-stream-stop" disabled={readOnly || liveBusy} onClick={() => onSetLive(false, Number(hours))}>
            {liveBusy ? <LoaderCircle size={24} className="spin" /> : <CircleStop size={24} />}
            {t(liveBusy ? 'ez.stream.sending' : 'ez.stream.stop')}
          </button>
        )}
      </section>

      {onAir ? (
        <>
          <EasyNote>{t('ez.stream.stopHelp')}</EasyNote>
          <EasyCard icon={Timer} title={t('ez.stream.longerTitle')} help={t('ez.stream.longerHelp')}>
            {hourChoice}
            <button type="button" className="btn ez-stream-longer" disabled={readOnly || liveBusy} onClick={() => onSetLive(true, Number(hours))}>
              <Timer size={18} /> {t('ez.stream.longer', { time: endsAt(Number(hours)) })}
            </button>
          </EasyCard>
        </>
      ) : (
        <>
          <EasyCard icon={Link2} title={t('ez.stream.linkTitle')} help={t('ez.stream.linkHelp')}>
            <div className="ez-stream-link">
              <label htmlFor={fieldId}>{t('ez.stream.linkLabel')}</label>
              <input
                id={fieldId}
                className="input ez-input"
                value={text}
                disabled={readOnly || liveBusy}
                placeholder={t('ez.stream.linkExample')}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={link.state === 'bad'}
                aria-describedby={whyId}
                onFocus={(e) => e.target.select()}
                onChange={(e) => type(e.target.value)}
              />
            </div>
            {link.state === 'ok' && (
              <div className="ez-stream-found" role="status">
                <Check size={20} aria-hidden="true" />
                <div>
                  <strong>{linkText(link)}</strong>
                  <span>{t(link.site === 'youtube' ? 'ez.stream.youtubeCheck' : 'ez.stream.notOnTv')}</span>
                </div>
              </div>
            )}
            {link.state === 'bad' && (
              <EasyNote tone="warn">
                {t(PROBLEMS[link.why])}
                {link.fix && (
                  <button type="button" className="btn ez-stream-fix" disabled={readOnly} onClick={() => type(link.fix ?? '')}>
                    <Check size={16} /> {t('ez.stream.useFix', { link: link.fix.replace(/^https:\/\/(www\.)?/, '') })}
                  </button>
                )}
              </EasyNote>
            )}
          </EasyCard>

          <EasyCard icon={Timer} title={t('ez.stream.hoursTitle')} help={t('ez.stream.hoursHelp')}>
            {hourChoice}
          </EasyCard>

          <div className="ez-stream-go">
            <button type="button" className="ez-stream-start" disabled={blocked !== null || liveBusy} aria-describedby={whyId} onClick={() => onSetLive(true, Number(hours))}>
              {liveBusy ? <LoaderCircle size={28} className="spin" /> : <Radio size={28} />}
              {t(liveBusy ? 'ez.stream.sending' : 'ez.stream.start')}
            </button>
            <p id={whyId} className={blocked ? 'is-blocked' : undefined}>
              {blocked ?? t('ez.stream.startHelp', { time: endsAt(Number(hours)) })}
            </p>
          </div>
        </>
      )}

      <EasyCard icon={Type} title={t('ez.stream.textTitle')} help={t(onAir ? 'ez.stream.textHelpOn' : 'ez.stream.textHelpOff')}>
        <div className="ez-stream-pic">
          <span className="ez-stream-badge" aria-hidden="true">
            <i /> LIVE
          </span>
          <div className="ez-stream-pic-text">
            <div className="ez-stream-pic-title">
              <EasyText label={t('ez.stream.title')} value={stream?.text} disabled={readOnly || liveBusy} maxLength={80} placeholder={t('ez.stream.titleExample')} onChange={(v) => mutate((d) => patchStream(d, { text: v }))} />
            </div>
            <EasyText label={t('ez.stream.subtitle')} value={stream?.subtitle} disabled={readOnly || liveBusy} maxLength={120} placeholder={t('ez.stream.subtitleExample')} onChange={(v) => mutate((d) => patchStream(d, { subtitle: v }))} />
          </div>
          <ArrowUpRight size={24} aria-hidden="true" />
        </div>
        {!hasTitle(stream) && (
          <EasyNote tone="warn">
            {t('ez.stream.noTitle')}
            <button type="button" className="btn ez-stream-fix" disabled={readOnly || liveBusy} onClick={() => mutate((d) => patchStream(d, { text: readyTitle() }))}>
              <Check size={16} /> {t('ez.stream.useReady')}
            </button>
          </EasyNote>
        )}
      </EasyCard>
      <EasyNote>{t('ez.stream.tip')}</EasyNote>
    </div>
  );
}
