import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from '../ThemeContext';
import { useLexicon } from '../LexiconContext';
import {
  SanctuaryMonacoEditor,
  defineSanctuaryMonacoThemes,
  useSanctuaryMonacoTheme,
} from '../utils/monacoTheme';
import { VAULT_CHIP_CLASS, HoverTooltip } from '../shared';

interface WorkbenchRawEditorProps {
   value: string;
   onChange: (val: string) => void;
   language: string;
   isLight: boolean;
   problemsList: any[];
   setProblemsList: (list: any[]) => void;
   onEditorMount?: (editor: any, monaco: any) => void;
   isResizingPreview?: boolean;
   wordWrap?: boolean;
   fileName?: string;
   isDirty?: boolean;
   showSyncScroll?: boolean;
   isScrollLocked?: boolean;
   onToggleScrollLock?: () => void;
}

export const WorkbenchRawEditor: React.FC<WorkbenchRawEditorProps> = ({
   value,
   onChange,
   language,
   isLight,
   problemsList,
   onEditorMount,
   isResizingPreview = false,
   wordWrap: initialWordWrap = true,
   fileName,
   isDirty,
   showSyncScroll = false,
   isScrollLocked = false,
   onToggleScrollLock,
}) => {
   const { currentTheme } = useTheme();
   const { t } = useLexicon();
   const editorInstanceRef = useRef<any>(null);
   const hostContainerRef = useRef<HTMLDivElement | null>(null);
   const [wordWrap, setWordWrap] = useState<boolean>(initialWordWrap);
   const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

   useSanctuaryMonacoTheme(currentTheme, isLight);

   useEffect(() => {
      const host = hostContainerRef.current;
      if (!host || typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver((entries) => {
         const rect = entries[0]?.contentRect;
         if (!rect || rect.width <= 0 || rect.height <= 0) return;
         try {
            editorInstanceRef.current?.layout({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
         } catch {}
      });
      ro.observe(host);
      return () => ro.disconnect();
   }, []);

   const handleEditorWillMount = (monaco: any) => {
      defineSanctuaryMonacoThemes(monaco, currentTheme);
   };

   const handleChange = (val: string | undefined) => {
      if (val === undefined) return;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => {
         onChange(val);
      }, 300);
   };

   return (
      <div className={`monaco-wrapper flex-1 relative w-full h-full flex flex-col min-w-0 overflow-hidden rounded-2xl ${isResizingPreview ? 'pointer-events-none select-none' : ''}`}>
         <div className="shrink-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
               <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined !text-[15px]">
                     {language === "json" ? t("icon_data_object", "data_object") : t("icon_code", "code")}
                  </span>
               </div>
               <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  {fileName ? (
                     <>
                        <span className="text-xs font-black text-[var(--text)] leading-snug break-words font-mono">
                           {fileName}
                        </span>
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--subtext)] opacity-85 leading-snug break-words">
                           {language}
                        </span>
                     </>
                  ) : (
                     <span className="text-xs font-black text-[var(--text)] uppercase tracking-wider leading-snug break-words font-mono">
                        {language}
                     </span>
                  )}
               </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
               <div className="relative flex">
                  <button
                     type="button"
                     onClick={() => setWordWrap(prev => !prev)}
                     className={`${VAULT_CHIP_CLASS} ${
                        wordWrap ? 'sa-glass-pill-active' : 'hover:sa-glass-pill-active'
                     } transition-all cursor-pointer`}
                  >
                     <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_wrap_text", "wrap_text")}
                     </span>
                     <span className="hidden sm:inline">{t("cw_wrap_lines", "Wrap Lines")}</span>
                  </button>
                  <HoverTooltip title={t("cw_wrap_lines", "Wrap Lines")} />
               </div>

               {showSyncScroll && onToggleScrollLock && (
                  <div className="relative flex">
                     <button
                        type="button"
                        onClick={onToggleScrollLock}
                        className={`${VAULT_CHIP_CLASS} ${
                           isScrollLocked ? 'sa-glass-pill-active' : 'hover:sa-glass-pill-active'
                        } transition-all cursor-pointer`}
                     >
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                           {isScrollLocked ? t("icon_lock", "lock") : t("icon_lock_open", "lock_open")}
                        </span>
                        <span className="hidden sm:inline">{t("sync_scroll", "Sync Scroll")}</span>
                     </button>
                     <HoverTooltip title={t("sync_scroll", "Sync Scroll")} />
                  </div>
               )}

               {isDirty !== undefined && (
                  <div className={VAULT_CHIP_CLASS}>
                     <span
                        className={`material-symbols-outlined !text-[12px] ${
                           problemsList.length > 0
                              ? "text-[var(--danger)]"
                              : isDirty
                                 ? "text-[var(--warning)]"
                                 : "text-[var(--success)]"
                        }`}
                     >
                        {problemsList.length > 0
                           ? t("icon_error", "error")
                           : isDirty
                              ? t("icon_edit_note", "edit_note")
                              : t("icon_check_circle", "check_circle")}
                     </span>
                     <span className="hidden sm:inline">
                        {isDirty ? t("unsaved_changes", "Modified") : t("status_synced", "Synced")}
                     </span>
                  </div>
               )}
            </div>
         </div>

         <div ref={hostContainerRef} className="flex-1 min-h-0 relative w-full">
            <SanctuaryMonacoEditor
               height="100%"
               language={language}
               theme={isLight ? "sanctuary-glass-light" : "sanctuary-glass-dark"}
               beforeMount={handleEditorWillMount}
               value={value}
               onChange={handleChange}
               options={{
                  hover: { enabled: 'on', above: false },
                  smoothScrolling: true,
                  automaticLayout: true,
                  wordWrap: wordWrap ? 'on' : 'off',
                  minimap: { enabled: false },
               }}
               onMount={(editor, monaco) => {
                  editorInstanceRef.current = editor;
                  (window as any).monaco = monaco;
                  defineSanctuaryMonacoThemes(monaco, currentTheme);
                  requestAnimationFrame(() => {
                     const rect = hostContainerRef.current?.getBoundingClientRect();
                     if (rect && rect.width > 0 && rect.height > 0) {
                        try {
                           editor.layout({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
                        } catch {}
                     }
                  });

                  editor.onContextMenu((e: any) => {
                     if (e.event) {
                        if (e.event.browserEvent) e.event.browserEvent.preventDefault();
                        window.dispatchEvent(new CustomEvent('sanctuary-monaco-contextmenu', {
                           detail: {
                              x: e.event.posx,
                              y: e.event.posy,
                              target: e.target?.element || document.body
                           }
                        }));
                     }
                  });

                  if (onEditorMount) {
                     onEditorMount(editor, monaco);
                  }
               }}
            />
         </div>
      </div>
   );
};
