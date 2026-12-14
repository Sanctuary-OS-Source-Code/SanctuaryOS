import { useLexicon } from '../LexiconContext';
import { useStore } from '../store';
import {
  SidePanel,
  UniversalGroup,
} from '../shared';
import { SettingsPickerCard } from '../settings-tabs/shared';

export function formatSampleDatePreview(format: string, date: Date = new Date()): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  if (format === 'DD/MM/YYYY') return `${dd}/${mm}/${yyyy}`;
  if (format === 'YYYY-MM-DD') return `${yyyy}-${mm}-${dd}`;
  return `${mm}/${dd}/${yyyy}`;
}

export default function DateFormatSidePanel({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((state) => state.dateFormat);
  const setDateFormat = useStore((state) => state.setDateFormat);
  const pushStatus = useStore((state) => state.pushStatus);

  const sampleNow = new Date();

  const formatOptions = [
    {
      id: 'MM/DD/YYYY',
      title: 'MM/DD/YYYY',
      shortCode: 'MDY',
      region: t('date_format_region_us', 'United States'),
      desc: t(
        'date_format_card_mdy_desc',
        'Month-first calendar layout commonly used across North American timestamps and logs.'
      ),
      icon: t('icon_event', 'event'),
    },
    {
      id: 'DD/MM/YYYY',
      title: 'DD/MM/YYYY',
      shortCode: 'DMY',
      region: t('date_format_region_intl', 'International'),
      desc: t(
        'date_format_card_dmy_desc',
        'Day-first calendar layout standard across Europe, Oceania, Latin America, and global communities.'
      ),
      icon: t('icon_public', 'public'),
    },
    {
      id: 'YYYY-MM-DD',
      title: 'YYYY-MM-DD',
      shortCode: 'ISO',
      region: t('date_format_region_iso', 'ISO 8601'),
      desc: t(
        'date_format_card_ymd_desc',
        'Chronologically sortable technical format ideal for {Backups}, release ledgers, and audit logs.'
      ),
      icon: t('icon_terminal', 'terminal'),
    },
  ];

  const handleSelectFormat = (nextFormat: string) => {
    if (nextFormat === dateFormat) return;
    const preview = formatSampleDatePreview(nextFormat, sampleNow);
    setDateFormat(nextFormat as any);
    pushStatus?.(
      `${t('settings_date_format_title', 'Date Format')}: ${nextFormat} (${preview})`,
      'success'
    );
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t('settings_date_format_title', 'Date Format')}
      subtitle={t(
        'settings_date_format_desc',
        'Choose how dates are displayed on Comm-Link posts, dispatches, release notes, and records across the OS.'
      )}
      icon={t('icon_calendar_month', 'calendar_month')}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-full md:w-[660px]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <UniversalGroup
          title={t('date_format_select_group', 'Timestamp Layouts')}
          icon={t('icon_today', 'today')}
          count={formatOptions.length}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
            {formatOptions.map((opt) => {
              const isSelected = dateFormat === opt.id;
              const previewStr = formatSampleDatePreview(opt.id, sampleNow);
              return (
                <SettingsPickerCard
                  key={opt.id}
                  title={opt.title}
                  subtitle={opt.desc}
                  icon={opt.icon}
                  isSelected={isSelected}
                  chipLabel={opt.region}
                  tileValue={opt.shortCode}
                  rows={[
                    {
                      label: t('preview', 'Preview'),
                      value: previewStr,
                      icon: t('icon_schedule', 'schedule'),
                      mono: true,
                      tone: isSelected ? 'accent' : 'neutral',
                    },
                    {
                      label: t('region', 'Standard'),
                      value: opt.region,
                    },
                  ]}
                  onClick={() => handleSelectFormat(opt.id)}
                />
              );
            })}
          </div>
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
