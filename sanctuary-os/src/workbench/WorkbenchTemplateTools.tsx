import React from 'react';
import { CustomDropdown, HoverTooltip } from '../shared';

interface WorkbenchTemplateToolsProps {
   parsedData: any;
   rawText: string;
   setRawText: (val: string) => void;
   files: any[];
   t: (k: string, f?: string) => string;
   handleInsertSnippet: (snippet: string) => void;
   handleAutoMap?: () => void;
}

export const WorkbenchTemplateTools: React.FC<WorkbenchTemplateToolsProps> = ({
   parsedData,
   rawText,
   setRawText,
   files,
   t,
   handleInsertSnippet,
   handleAutoMap
}) => {
   const snippetOptions = [
      { id: "category", label: t("category", "Category"), icon: t("icon_create_new_folder", "create_new_folder") },
      { id: "group", label: t("workbench_add_group", "Group"), icon: t("icon_account_tree", "account_tree") },
      { id: "boolean", label: t("workbench_add_boolean", "Boolean"), icon: t("icon_toggle_on", "toggle_on") },
      { id: "number", label: t("workbench_add_number", "Number"), icon: t("icon_pin", "pin") },
      { id: "tuple", label: t("workbench_add_tuple", "Range / Tuple"), icon: t("icon_swap_horiz", "swap_horiz") },
      { id: "string", label: t("workbench_add_string", "Text"), icon: t("icon_title", "title") },
      { id: "dropdown", label: t("support_type_dropdown", "Dropdown"), icon: t("icon_dropdown", "arrow_drop_down_circle") },
      { id: "keybinding", label: t("workbench_add_keybinding", "Keybind"), icon: t("icon_keyboard", "keyboard") },
   ];

   const handleSelectSnippet = (kind: string) => {
      if (kind === "category") {
         try {
            const parsed = JSON.parse(rawText || '{}');
            if (!parsed.categories) parsed.categories = [];
            parsed.categories.push({ id: "new_category", name_key: "New Category", icon_key: "folder" });
            setRawText(JSON.stringify(parsed, null, 2));
         } catch {
            alert(t("err_invalid_json", "Invalid JSON"));
         }
         return;
      }
      if (kind === "group") {
         handleInsertSnippet(`{\n  "key": "New_Group",\n  "path": "New_Group",\n  "type": "group",\n  "label_key": "Group Setting",\n  "desc_key": "Group of nested settings",\n  "category": "general",\n  "settings": []\n}`);
      } else if (kind === "boolean") {
         handleInsertSnippet(`{\n  "key": "New_Boolean",\n  "path": "New_Boolean",\n  "type": "boolean",\n  "label_key": "Boolean Setting",\n  "desc_key": "True or False",\n  "category": "general",\n  "default": false\n}`);
      } else if (kind === "number") {
         handleInsertSnippet(`{\n  "key": "New_Number",\n  "path": "New_Number",\n  "type": "number",\n  "label_key": "Number Setting",\n  "desc_key": "Description",\n  "category": "general",\n  "allow_decimals": false,\n  "min": 0,\n  "max": 100,\n  "default": 50\n}`);
      } else if (kind === "tuple") {
         handleInsertSnippet(`{\n  "key": "New_Range",\n  "path": "New_Range",\n  "type": "tuple",\n  "label_key": "Range Setting",\n  "desc_key": "Comma-separated min/max bounds",\n  "category": "general",\n  "allow_decimals": false,\n  "min": -100,\n  "max": 100,\n  "step": 1,\n  "default": "-100,100"\n}`);
      } else if (kind === "string") {
         handleInsertSnippet(`{\n  "key": "New_String",\n  "path": "New_String",\n  "type": "string",\n  "label_key": "String Setting",\n  "desc_key": "Description",\n  "category": "general",\n  "default": ""\n}`);
      } else if (kind === "dropdown") {
         handleInsertSnippet(`{\n  "key": "New_Dropdown",\n  "path": "New_Dropdown",\n  "type": "dropdown",\n  "label_key": "Dropdown Setting",\n  "desc_key": "Description",\n  "category": "general",\n  "options": [\n    {\n      "value": "opt1",\n      "label_key": "Option 1"\n    }\n  ],\n  "default": "opt1"\n}`);
      } else if (kind === "keybinding") {
         handleInsertSnippet(`{\n  "key": "New_Keybinding",\n  "path": "New_Keybinding",\n  "type": "keybinding",\n  "label_key": "Keybinding Setting",\n  "desc_key": "Bind a key",\n  "category": "general",\n  "key_format": "literal",\n  "allow_multiple": false\n}`);
      }
   };

   return (
      <div className="flex items-center justify-between gap-2.5 shrink-0 glass-panel rounded-2xl p-2 border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
         <div className="flex items-center gap-2 flex-1 min-w-0">
            {parsedData && (
               <CustomDropdown
                  className="h-9 flex-1 max-w-[260px]"
                  buttonClassName="!h-9 !px-3.5 !rounded-xl glass-surface !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !text-[11px] font-bold"
                  value={parsedData.target_file ? [parsedData.target_file] : []}
                  onChange={(val: string[]) => {
                     try {
                        const parsed = JSON.parse(rawText || '{}');
                        parsed.target_file = val[0];
                        setRawText(JSON.stringify(parsed, null, 2));
                     } catch {
                        alert(t("err_invalid_json", "Invalid JSON"));
                     }
                  }}
                  options={[
                     ...files.filter((f: any) => !f.name.toLowerCase().endsWith('.json')).map((f: any) => ({ id: f.path.split(/[\\/]/).pop() || f.name, label: f.path.split(/[\\/]/).pop() || f.name })),
                     ...(parsedData.target_file && !files.find((f: any) => f.name.toLowerCase() === parsedData.target_file.toLowerCase())
                        ? [{ id: parsedData.target_file, label: parsedData.target_file }]
                        : [])
                  ]}
                  placeholder={t("ui_placeholder_target_file", "Select target file...")}
                  disableTint={true}
               />
            )}
            {handleAutoMap && (
               <div className="relative group flex shrink-0">
                  <button
                     type="button"
                     onClick={handleAutoMap}
                     className="h-9 px-3 rounded-xl flex items-center gap-1.5 transition-all glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:sa-glass-pill-active text-[var(--text)] text-[10px] font-black uppercase tracking-wider cursor-pointer"
                  >
                     <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                        {t("icon_auto_fix_high", "auto_fix_high")}
                     </span>
                     <span className="hidden sm:inline">{t("workbench_btn_automap_short", "Auto-Map")}</span>
                  </button>
                  <HoverTooltip title={t("workbench_btn_automap", "Auto-Map Target Keys")} variant="info" />
               </div>
            )}
         </div>

         <div className="w-[170px] shrink-0">
            <CustomDropdown
               className="h-9 w-full"
               buttonClassName="!h-9 !px-3 !rounded-xl glass-surface !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !text-[11px] font-bold"
               value={[]}
               options={snippetOptions}
               placeholder={t("workbench_insert_snippet_ph", "+ Insert Field...")}
               onChange={(val: string[]) => {
                  if (val[0]) handleSelectSnippet(val[0]);
               }}
               disableTint={true}
            />
         </div>
      </div>
   );
};
