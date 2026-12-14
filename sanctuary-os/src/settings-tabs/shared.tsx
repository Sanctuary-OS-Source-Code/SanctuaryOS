import React from 'react';
import { CustomDropdown, HoverTooltip, VAULT_CHIP_CLASS } from '../shared';
import { useLexicon } from '../LexiconContext';
import { UniversalCard } from '../components/universal/UniversalCard';

export type SettingsTone = 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

export function resolveSettingsToneVar(tone: SettingsTone = 'accent'): string {
  if (tone === 'success') return 'var(--success)';
  if (tone === 'warning') return 'var(--warning)';
  if (tone === 'danger') return 'var(--danger)';
  if (tone === 'neutral') return 'var(--subtext)';
  return 'var(--accent)';
}

export function resolveSettingsToneTextClass(tone: SettingsTone = 'accent'): string {
  if (tone === 'success') return 'text-[var(--success)]';
  if (tone === 'warning') return 'text-[var(--warning)]';
  if (tone === 'danger') return 'text-[var(--danger)]';
  if (tone === 'neutral') return 'text-[var(--subtext)]';
  return 'text-[var(--accent)]';
}

export interface SettingsTelemetryRow {
  label: React.ReactNode;
  value?: React.ReactNode;
  icon?: string;
  tone?: SettingsTone;
  mono?: boolean;
  barPercent?: number;
}

export function SettingsBannerOverlay({
  statusLabel,
  statusIcon,
  tone = 'accent',
  extraChip,
  toggleChecked,
  toggleDanger,
  toggleDisabled,
  onToggleClick,
  actionIcon,
  actionTooltip,
  onActionClick,
  secondaryAction = false,
}: {
  statusLabel?: React.ReactNode;
  statusIcon?: string;
  tone?: SettingsTone;
  extraChip?: React.ReactNode;
  toggleChecked?: boolean;
  toggleDanger?: boolean;
  toggleDisabled?: boolean;
  onToggleClick?: (e: React.MouseEvent) => void;
  actionIcon?: string;
  actionTooltip?: string;
  onActionClick?: (e: React.MouseEvent) => void;
  secondaryAction?: boolean;
}) {
  const toneTextCls = resolveSettingsToneTextClass(tone);
  const hasToggle = typeof toggleChecked === 'boolean';

  return (
    <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20 pointer-events-none">
      <div className="flex items-center gap-1.5 min-w-0 pointer-events-auto">
        {statusLabel !== undefined && statusLabel !== null && (
          <span className={`${VAULT_CHIP_CLASS} max-w-[220px]`}>
            {statusIcon && (
              <span className={`material-symbols-outlined !text-[12px] shrink-0 ${toneTextCls}`}>
                {statusIcon}
              </span>
            )}
            <span className={`truncate ${tone === 'neutral' ? '' : toneTextCls}`}>
              {statusLabel}
            </span>
          </span>
        )}
        {extraChip}
      </div>

      {hasToggle ? (
        <div
          onClick={
            onToggleClick
              ? (e) => {
                  e.stopPropagation();
                  if (!toggleDisabled) onToggleClick(e);
                }
              : undefined
          }
          className={`${
            onToggleClick ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
          } ${toggleDisabled ? 'opacity-40 grayscale cursor-not-allowed' : ''} shrink-0 ml-auto`}
        >
          <SettingsToggle checked={toggleChecked} danger={toggleDanger} />
        </div>
      ) : secondaryAction && actionIcon ? (
        <div
          className="flex items-center gap-1 pointer-events-auto shrink-0 ml-auto"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActionClick?.(e);
            }}
            className="relative w-7 h-7 rounded-lg transition-all glass-surface border border-[color-mix(in_srgb,var(--text)_15%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_35%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] cursor-pointer shadow-sm"
          >
            <span className="material-symbols-outlined !text-[14px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
              {actionIcon}
            </span>
            {actionTooltip && (
              <HoverTooltip title={actionTooltip} variant="accent" vAlign="bottom" />
            )}
          </button>
        </div>
      ) : null}
    </div>
  );
}
(SettingsBannerOverlay as any).isFullOverlay = true;

export function SettingsTelemetryBanner({
  icon,
  tone = 'accent',
  tileValue,
  tileLabel,
  rows,
  pathValue,
  pathLabel,
  compact = false,
}: {
  icon: string;
  tone?: SettingsTone;
  tileValue?: React.ReactNode;
  tileLabel?: React.ReactNode;
  rows?: SettingsTelemetryRow[];
  pathValue?: string;
  pathLabel?: React.ReactNode;
  compact?: boolean;
}) {
  const { t } = useLexicon();
  const toneVar = resolveSettingsToneVar(tone);

  return (
    <div
      className="w-full h-full relative overflow-hidden select-none border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
      style={{
        background: `radial-gradient(circle at 82% 20%, color-mix(in srgb, ${toneVar} 20%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg)`,
      }}
    >
      <span
        className="material-symbols-outlined absolute -right-2 -bottom-3 !text-[72px] opacity-[0.04] pointer-events-none select-none rotate-[-10deg]"
        style={{ color: toneVar }}
      >
        {icon}
      </span>

      <div
        className={`absolute inset-x-3 ${
          compact ? 'top-[46px] bottom-2' : 'top-[52px] bottom-2.5'
        } flex gap-2 pointer-events-none z-10`}
      >
        <div
          className={`${
            compact ? 'w-14' : 'w-16'
          } h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-0.5 shrink-0`}
        >
          <span
            className={`material-symbols-outlined ${compact ? '!text-[16px]' : '!text-[18px]'}`}
            style={{ color: toneVar }}
          >
            {icon}
          </span>
          {tileValue !== undefined && tileValue !== null ? (
            <span className="text-[9.5px] font-black uppercase tracking-wider text-[var(--text)] leading-none tabular-nums truncate max-w-full">
              {tileValue}
            </span>
          ) : (
            <div
              className="w-5 h-1 rounded-full opacity-75 mt-0.5"
              style={{
                background: `color-mix(in srgb, ${toneVar} 65%, transparent)`,
              }}
            />
          )}
          {tileLabel !== undefined && tileLabel !== null && (
            <span className="text-[7px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-75 truncate max-w-full">
              {tileLabel}
            </span>
          )}
        </div>

        <div className="flex-1 h-full flex flex-col justify-center gap-1.5 min-w-0">
          {pathValue !== undefined ? (
            <>
              <div className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="material-symbols-outlined !text-[11px] shrink-0"
                    style={{ color: toneVar }}
                  >
                    {t('icon_folder', 'folder')}
                  </span>
                  <span className="text-[8.5px] font-black uppercase tracking-wider text-[var(--subtext)] truncate">
                    {pathLabel || t('directory', 'Directory')}
                  </span>
                </div>
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ background: toneVar }}
                />
              </div>
              <div className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center min-w-0">
                <span className="text-[9px] font-mono font-bold no-text-case text-[var(--text)] truncate w-full opacity-90">
                  {pathValue}
                </span>
              </div>
            </>
          ) : rows && rows.length > 0 ? (
            rows.slice(0, 2).map((row, idx) => {
              const rowToneVar = resolveSettingsToneVar(row.tone || tone);
              const rowToneCls = resolveSettingsToneTextClass(row.tone || tone);
              return (
                <div
                  key={idx}
                  className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0"
                >
                  <div className="flex items-center gap-1.5 min-w-0 shrink-0 max-w-[46%]">
                    {row.icon && (
                      <span
                        className="material-symbols-outlined !text-[11px] shrink-0"
                        style={{ color: rowToneVar }}
                      >
                        {row.icon}
                      </span>
                    )}
                    <span className="text-[9px] font-bold text-[var(--subtext)] truncate">
                      {row.label}
                    </span>
                  </div>
                  {typeof row.barPercent === 'number' ? (
                    <div className="flex-1 flex items-center justify-end gap-2 min-w-0">
                      <div className="w-full max-w-[96px] h-1.5 rounded-full bg-[color-mix(in_srgb,var(--text)_14%,transparent)] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.max(8, Math.min(100, row.barPercent))}%`,
                            background: rowToneVar,
                          }}
                        />
                      </div>
                      {row.value !== undefined && (
                        <span
                          className={`text-[9px] font-mono font-black tabular-nums shrink-0 ${rowToneCls}`}
                        >
                          {row.value}
                        </span>
                      )}
                    </div>
                  ) : (
                    row.value !== undefined && (
                      <span
                        className={`text-[9px] ${
                          row.mono ? 'font-mono font-bold no-text-case' : 'font-black uppercase tracking-wider'
                        } truncate max-w-[62%] text-right ${
                          row.tone ? rowToneCls : 'text-[var(--text)]'
                        }`}
                      >
                        {row.value}
                      </span>
                    )
                  )}
                </div>
              );
            })
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function SettingsPickerCard({
  title,
  subtitle,
  icon,
  isSelected,
  isDisabled,
  tone,
  chipLabel,
  tileValue,
  rows,
  onClick,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon: string;
  isSelected: boolean;
  isDisabled?: boolean;
  tone?: SettingsTone;
  chipLabel?: React.ReactNode;
  tileValue?: React.ReactNode;
  rows?: SettingsTelemetryRow[];
  onClick?: () => void;
}) {
  const { t } = useLexicon();
  const effectiveTone: SettingsTone =
    tone || (isSelected ? 'accent' : 'neutral');

  return (
    <UniversalCard
      layout="vertical-compact"
      isActive={isSelected}
      isDisabled={isDisabled}
      statusColor={
        effectiveTone === 'warning' && isSelected
          ? 'warning'
          : effectiveTone === 'danger' && isSelected
            ? 'danger'
            : undefined
      }
      onClick={isDisabled ? undefined : onClick}
      title={
        <span
          className={
            isSelected
              ? resolveSettingsToneTextClass(tone || 'accent')
              : ''
          }
        >
          {title}
        </span>
      }
      subtitle={subtitle}
      customIcon={
        <SettingsTelemetryBanner
          compact={true}
          icon={icon}
          tone={isSelected ? tone || 'accent' : 'neutral'}
          tileValue={tileValue}
          rows={rows}
        />
      }
      imageOverlay={
        <SettingsBannerOverlay
          tone={isSelected ? tone || 'accent' : 'neutral'}
          statusIcon={
            isSelected
              ? t('icon_check_circle', 'check_circle')
              : t('icon_radio_button_unchecked', 'radio_button_unchecked')
          }
          statusLabel={
            isSelected
              ? t('selected', 'Selected')
              : chipLabel || t('select', 'Select')
          }
        />
      }
    />
  );
}

export function CustomSettingsDropdown({ value, options, onChange }: any) {
  return (
    <div className="relative w-full z-10">
      <CustomDropdown
        value={value}
        options={options}
        onChange={(vals: any) => onChange(Array.isArray(vals) ? vals[0] : vals)}
        disableTint={true}
      />
    </div>
  );
}

export const TabContainer = ({ title, icon, actions, headerRight, children }: any) => (
  <div className="flex flex-col gap-5 w-full relative">
    <div className="flex flex-wrap items-center justify-between w-full gap-3 relative z-10 min-w-0">
      <div className="glass-panel rounded-xl flex items-stretch w-fit min-w-0 max-w-full overflow-hidden">
        <div className="p-2 pr-3.5 md:p-2.5 md:pr-4 flex items-center gap-3 md:gap-3.5 min-w-0">
          {icon && (
            <span className="w-8 h-8 md:w-9 md:h-9 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] flex items-center justify-center shrink-0 text-[var(--accent)]">
              <span className="material-symbols-outlined !text-[17px] md:!text-[19px]">{icon}</span>
            </span>
          )}
          <h2 className="text-sm sm:text-base font-black text-[var(--text)] capitalize tracking-tight leading-snug min-w-0 max-w-full m-0 whitespace-normal break-words">
            {title}
          </h2>
        </div>
        {actions && (
          <div className="flex items-stretch self-stretch shrink-0 border-l border-[color-mix(in_srgb,var(--text)_8%,transparent)] divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            {actions}
          </div>
        )}
      </div>
      {headerRight && (
        <div className="flex items-center gap-2.5 min-w-0 w-full sm:w-auto relative z-20">
          {headerRight}
        </div>
      )}
    </div>
    <div className="flex flex-col gap-8 w-full relative z-10">
      {children}
    </div>
  </div>
);

export function SettingsGrid({ children }: any) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full relative z-10">
      {children}
    </div>
  );
}

export function SettingsToggle({ checked, danger }: any) {
  return (
    <div
      className={`sa-glass-toggle ${checked ? "is-on" : ""}`}
      style={
        danger
          ? ({ "--toggle-accent": "var(--danger)" } as React.CSSProperties)
          : undefined
      }
    >
      <div className="sa-glass-toggle-thumb" />
    </div>
  );
}
