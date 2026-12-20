import React, { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLexicon } from '../LexiconContext';
import { useStore } from '../store';
import { useModalStore } from '../store/modalStore';
import { ActionButton, HoverTooltip } from '../shared';

export function SidePanelBrowserDownloads({
  downloadsQueue,
  setDownloadsQueue,
}: {
  downloadsQueue: string[];
  setDownloadsQueue: React.Dispatch<React.SetStateAction<string[]>>;
}) {
  const { t } = useLexicon();
  const guidedQueueLength = useModalStore((s) => s.guidedBrowserQueue?.length || 0);
  const autoImportedRef = useRef<Set<string>>(new Set());
  const [autoImportEnabled, setAutoImportEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sanctuary_guided_auto_import') !== 'false';
    } catch {
      return true;
    }
  });

  const markDownloadProcessed = useCallback((filePath: string) => {
    const w: any = window;
    if (!w.__processedDownloads || typeof w.__processedDownloads.set !== 'function') {
      w.__processedDownloads = new Map();
    }
    w.__processedDownloads.set(filePath, Date.now());
  }, []);

  const importDownloadedFile = useCallback(
    async (filePath: string) => {
      markDownloadProcessed(filePath);
      setDownloadsQueue((prev) => prev.filter((p) => p !== filePath));
      const moveOriginal =
        (localStorage.getItem('sanctuary_ingest_file_mode') || 'copy') === 'move';
      const preState = useModalStore.getState();
      const isGuidedActive = preState.guidedBrowserQueue.length > 0;
      const activeGuidedItem = isGuidedActive
        ? preState.guidedBrowserQueue[preState.guidedBrowserIndex] ||
          preState.guidedBrowserQueue[0]
        : null;

      let ingestSucceededOrStaged = false;
      try {
        const resStr = await invoke<string>('ingest_dropped_file', {
          path: filePath,
          forceReplace: false,
          targetFolder: activeGuidedItem?.targetFolder || null,
          moveOriginal,
          stageForIntercept: true,
        });
        ingestSucceededOrStaged = true;
        if (typeof resStr === 'string' && resStr.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(resStr);
            if (parsed?.__fomod_wizard && parsed?.plan?.session_id) {
              useModalStore.getState().enqueueInstallerWizard(parsed.plan);
            }
          } catch {}
        }
      } catch (err) {
        const errCode = String(err || '');
        if (
          errCode === 'DNA_MATCH' ||
          errCode === 'SETTINGS_CONFLICT' ||
          errCode === 'ZIP_DNA_MATCH' ||
          errCode === 'DOWNLOAD_INTERCEPT'
        ) {
          ingestSucceededOrStaged = true;
        } else {
          console.error('Failed to ingest file', err);
        }
      }

      if (!ingestSucceededOrStaged) return;

      const mState = useModalStore.getState();
      if (mState.guidedBrowserQueue.length > 0) {
        const total = mState.guidedBrowserQueue.length;
        const res = mState.advanceGuidedBrowserQueue('completed');
        if (res.done) {
          useStore
            .getState()
            .pushStatus(
              t(
                'guided_queue_ready_for_intercept_toast',
                'All {0} downloads captured — review in Intercept Panel to Keep or Disregard.'
              ).replace('{0}', String(total)),
              'success'
            );
          mState.clearGuidedBrowserQueue();
          mState.setIsSideBrowserOpen(false);
        } else if (res.nextItem) {
          useStore
            .getState()
            .pushStatus(
              t(
                'guided_queue_staged_advance_toast',
                'Download staged for intercept review! Advancing to {0} ({1} of {2})...'
              )
                .replace('{0}', res.nextItem.name || '')
                .replace('{1}', String((res.nextIndex || 0) + 1))
                .replace('{2}', String(total)),
              'info'
            );
        }
      }
    },
    [markDownloadProcessed, setDownloadsQueue, t]
  );

  // During an active Guided Update Stepper, always capture & stage every download so all downloads hit first,
  // then sum up in the unified Keep / Disregard Intercept Panel when the Guided Stepper finishes.
  useEffect(() => {
    if (guidedQueueLength <= 0 || downloadsQueue.length === 0) {
      return;
    }
    if (!autoImportEnabled && guidedQueueLength <= 0) {
      return;
    }
    for (const filePath of downloadsQueue) {
      if (!filePath || autoImportedRef.current.has(filePath)) continue;
      autoImportedRef.current.add(filePath);
      void importDownloadedFile(filePath);
    }
  }, [autoImportEnabled, guidedQueueLength, downloadsQueue, importDownloadedFile]);

  if (downloadsQueue.length === 0) return null;

  return (
    <div className="shrink-0 mx-4 mb-4 sm:mx-5 sm:mb-5 mt-0 glass-panel rounded-2xl p-4 flex flex-col gap-3 z-50 relative">
      <div className="flex items-center justify-between gap-3 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)] pb-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
            <span className="material-symbols-outlined !text-[18px] animate-bounce">
              {t("icon_download", "download")}
            </span>
          </div>
          <span className="text-xs font-black uppercase tracking-wider text-[var(--text)] truncate">
            {t("browser_downloads_intercepted", "Downloads Intercepted")}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {guidedQueueLength > 0 && (
            <button
              type="button"
              onClick={() => {
                const next = !autoImportEnabled;
                setAutoImportEnabled(next);
                try {
                  localStorage.setItem('sanctuary_guided_auto_import', String(next));
                } catch {}
              }}
              className={`glass-surface border px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1 transition-all ${
                autoImportEnabled
                  ? 'border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)]'
                  : 'border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)]'
              }`}
            >
              <span className="material-symbols-outlined !text-[12px]">
                {autoImportEnabled ? t('icon_bolt', 'bolt') : t('icon_pause', 'pause')}
              </span>
              {autoImportEnabled
                ? t('guided_auto_import_on', 'Auto-Import ON')
                : t('guided_auto_import_off', 'Auto-Import OFF')}
            </button>
          )}
          <span className="glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--text)] px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5">
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {t("icon_inventory_2", "inventory_2")}
            </span>
            {downloadsQueue.length}
          </span>
          {downloadsQueue.length > 1 && (
            <button
              type="button"
              onClick={() => {
                downloadsQueue.forEach(markDownloadProcessed);
                setDownloadsQueue([]);
              }}
              className="glass-surface px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--danger)] hover:!border-[color-mix(in_srgb,var(--danger)_40%,transparent)] transition-all"
            >
              {t("dismiss_all", "Dismiss All")}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[240px] overflow-y-auto custom-scrollbar pr-0.5">
        {downloadsQueue.map((filePath) => {
          const fileName = filePath.split(/[/\\]/).pop() || t("unknown", "Unknown");
          return (
            <div
              key={filePath}
              className="glass-surface p-3.5 rounded-2xl flex flex-col justify-between gap-3 group hover:!border-[color-mix(in_srgb,var(--accent)_40%,rgba(255,255,255,0.28))] transition-all"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 opacity-85">
                  {t("icon_archive", "archive")}
                </span>
                <span className="text-xs font-bold text-[var(--text)] truncate flex-1">
                  {fileName}
                  <HoverTooltip title={fileName} />
                </span>
              </div>

              <div className="flex items-center gap-2 w-full">
                <div className="flex-1 min-w-0">
                  <ActionButton
                    variant="glass"
                    icon={t("icon_close", "close")}
                    label={t("btn_ignore", "Ignore")}
                    className="!w-full !py-2 !px-3 !rounded-xl !text-[10px]"
                    onClick={() => {
                      markDownloadProcessed(filePath);
                      setDownloadsQueue((prev) => prev.filter((p) => p !== filePath));
                    }}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <ActionButton
                    variant="glass"
                    icon={t("icon_download", "download")}
                    label={t("btn_review_import", "Review & Import")}
                    className="!w-full !py-2 !px-3 !rounded-xl !text-[10px]"
                    onClick={() => void importDownloadedFile(filePath)}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
