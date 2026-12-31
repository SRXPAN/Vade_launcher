import { FileText, PlugZap } from 'lucide-react';
import type { AppSettings, PcRecord, PcRuntime } from '@vade/protocol';
import { useLeaveGuard } from './draftGuard';
import { useViewMode } from './viewMode';
import { useI18n, type I18nKey } from './i18n';
import type { ContentSectionId } from './siteContent/helpers';
import { SiteContentView } from './SiteContentView';
import { SiteView } from './SiteView';

export type SiteSection = 'content' | 'connection';

const SECTIONS: Array<{ id: SiteSection; icon: typeof FileText; labelKey: I18nKey }> = [
  { id: 'content', icon: FileText, labelKey: 'site.tabContent' },
  { id: 'connection', icon: PlugZap, labelKey: 'site.tabConnection' },
];


interface Props {
  section: SiteSection;
  onSection: (section: SiteSection) => void;
  /** Editor section to open with (e.g. prices, from the TV section) */
  contentSection?: ContentSectionId;
  settings: AppSettings;
  onSaved: (s: AppSettings) => void;
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  onOpenTvTab: () => void;
}

/** The club website in one place: what it says (hours, prices, promo, …) and how the launcher is connected to it. */
export function SiteHub({ section, onSection, contentSection, settings, onSaved, pcs, runtimes, onOpenTvTab }: Props) {
  const { t } = useI18n();
  const leave = useLeaveGuard();
  const { simple } = useViewMode();
  return (
    <>
      {/* How the launcher reaches the website is set up once: not a choice for every day */}
      {!(simple && section === 'content') && <div className="section-bar">
        <nav className="section-tabs" role="tablist" aria-label={t('nav.site')}>
          {SECTIONS.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={section === x.id}
              className={section === x.id ? 'active' : ''}
              onClick={() => section !== x.id && leave(() => onSection(x.id))}
            >
              <x.icon size={15} /> {t(x.labelKey)}
            </button>
          ))}
        </nav>
      </div>}
      {section === 'content' ? (
        <SiteContentView
          settings={settings}
          pcs={pcs}
          runtimes={runtimes}
          initialSection={contentSection}
          onOpenSiteTab={() => leave(() => onSection('connection'))}
          onOpenTvTab={onOpenTvTab}
        />
      ) : (
        <SiteView settings={settings} onSaved={onSaved} pcs={pcs} runtimes={runtimes} />
      )}
    </>
  );
}
