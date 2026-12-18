import React, { useState } from 'react';
import { useLexicon } from '../LexiconContext';
import {
  SidePanel,
  SidePanelHeroCard,
  SidePanelFilterBar,
  DashboardStatTile,
  UniversalGroup,
  PanelHeaderGroup,
  PanelHeaderButton,
  StatBox,
  VAULT_CHIP_CLASS,
} from '../shared';
import { useStore } from '../store';

interface WorkbenchTemplateGuideProps {
  isOpen: boolean;
  onClose: () => void;
  embedded?: boolean;
}

export const WorkbenchTemplateGuide: React.FC<WorkbenchTemplateGuideProps> = ({
  isOpen,
  onClose,
  embedded = false,
}) => {
  const { t } = useLexicon();
  const pushStatus = useStore((state) => state.pushStatus);
  const [guideTab, setGuideTab] = useState<'controls' | 'json'>('controls');

  const exampleJson = `{
  "template_id": "custom_template_abcd",
  "schema_version": 2,
  "supported_mod_versions": [
    "1.0.0"
  ],
  "target_file": "my_mod_settings.cfg",
  "parser_type": "json",
  "write_scope": "active_mod_folder",
  "mod_author": "Unknown",
  "template_author": "Sanctuary OS Citizen",
  "template_version": "1.0.0",
  "categories": [
    {
      "id": "general",
      "name_key": "category_general",
      "icon_key": "icon_tune"
    }
  ],
  "settings": [
    {
      "key": "My_Group_Setting",
      "path": "My_Group_Setting",
      "type": "group",
      "label_key": "Group Setting",
      "desc_key": "A nested group of settings",
      "category": "general",
      "settings": [
        {
          "key": "My_Boolean_Setting",
          "path": "My_Boolean_Setting",
          "type": "boolean",
          "label_key": "Boolean Setting",
          "desc_key": "True or False",
          "category": "general",
          "default": false
        }
      ]
    },
    {
      "key": "My_Number_Setting",
      "path": "My_Number_Setting",
      "type": "number",
      "label_key": "Number Settings",
      "desc_key": "Predefined Number Range",
      "category": "general",
      "allow_decimals": false,
      "min": 0,
      "max": 100,
      "default": 50
    },
    {
      "key": "My_String_Setting",
      "path": "My_String_Setting",
      "type": "string",
      "label_key": "String Settings",
      "desc_key": "Custom Text Input",
      "category": "general",
      "default": "Default Text"
    },
    {
      "key": "My_Dropdown_Setting",
      "path": "My_Dropdown_Setting",
      "type": "dropdown",
      "label_key": "Dropdown Settings",
      "desc_key": "Predefined Dropdown Options",
      "category": "general",
      "options": [
        { "value": "A", "label_key": "Option A" },
        { "value": "B", "label_key": "Option B" }
      ],
      "default": "A"
    },
    {
      "key": "My_Keybinding_Setting",
      "path": "My_Keybinding_Setting",
      "type": "keybinding",
      "label_key": "Action Bind",
      "desc_key": "Press a key to bind",
      "category": "general",
      "key_format": "literal",
      "allow_multiple": false
    }
  ]
}`;

  const controlSpecs = [
    {
      typeKey: 'boolean',
      icon: t('icon_toggle_on', 'toggle_on'),
      title: t('wb_guide_ctrl_bool_title', 'Boolean Toggle'),
      desc: t(
        'wb_guide_ctrl_bool_desc',
        'Renders a Liquid Glass on/off switch writing true/false (or INI 1/0) directly to the target key path.'
      ),
    },
    {
      typeKey: 'number',
      icon: t('icon_tune', 'tune'),
      title: t('wb_guide_ctrl_num_title', 'Numeric Range & Step'),
      desc: t(
        'wb_guide_ctrl_num_desc',
        'Interactive slider and numeric input supporting min, max, default, and integer or decimal precision.'
      ),
    },
    {
      typeKey: 'dropdown',
      icon: t('icon_list', 'list'),
      title: t('wb_guide_ctrl_drop_title', 'Option Dropdown'),
      desc: t(
        'wb_guide_ctrl_drop_desc',
        'Maps human-readable option labels to exact underlying engine values via options[{ value, label_key }].'
      ),
    },
    {
      typeKey: 'string',
      icon: t('icon_edit_note', 'edit_note'),
      title: t('wb_guide_ctrl_str_title', 'Text Input'),
      desc: t(
        'wb_guide_ctrl_str_desc',
        'Single-line text control preserving surrounding comments and formatting in JSONC, TOML, YAML, INI, and CFG files.'
      ),
    },
    {
      typeKey: 'keybinding',
      icon: t('icon_keyboard', 'keyboard'),
      title: t('wb_guide_ctrl_key_title', 'Hotkey & Controller Bind'),
      desc: t(
        'wb_guide_ctrl_key_desc',
        'Live key-capture pill supporting literal key names, virtual key codes, and multi-key chord combinations.'
      ),
    },
    {
      typeKey: 'group',
      icon: t('icon_folder_open', 'folder_open'),
      title: t('wb_guide_ctrl_grp_title', 'Nested Category Group'),
      desc: t(
        'wb_guide_ctrl_grp_desc',
        'Organizes related settings into clean visual cards and category filter tiles inside the Workbench drawer.'
      ),
    },
  ];

  const handleCopyExample = () => {
    navigator.clipboard.writeText(exampleJson);
    pushStatus(t('alert_copied', 'Copied'), 'success');
  };

  const bodyContent = (
    <div className="flex flex-col gap-5 text-[var(--text)] pb-8">
      <SidePanelHeroCard
        title={t('author_guide_intro', 'Workbench Template Schema')}
        description={t(
          'author_guide_fields_desc',
          'Define interactive visual controls for {Mod} configuration files while preserving user comments and formatting.'
        )}
        overline={t('guide_subtitle', 'Schema v2 Reference')}
        icon={t('icon_design_services', 'design_services')}
        badge="v2"
        badgeIcon={t('icon_verified', 'verified')}
        variant="accent"
      >
        <div className="grid grid-cols-2 gap-3 pt-1">
          <StatBox
            label={t('wb_guide_stat_controls', 'Control Types')}
            value={`6 ${t('types', 'Types')}`}
            icon={t('icon_tune', 'tune')}
            iconColorClass="text-[var(--accent)]"
          />
          <StatBox
            label={t('wb_guide_stat_parsers', 'Supported Parsers')}
            value="JSON / TOML / INI / YAML"
            icon={t('icon_code', 'code')}
            iconColorClass="text-[var(--accent)]"
          />
        </div>
      </SidePanelHeroCard>

      <SidePanelFilterBar className="grid-cols-2 gap-2.5">
        <DashboardStatTile
          variant="filter"
          active={guideTab === 'controls'}
          onClick={() => setGuideTab('controls')}
          icon={t('icon_tune', 'tune')}
          label={t('wb_guide_tab_controls', 'Visual Controls')}
          value={`6 ${t('types', 'Types')}`}
          colorClass="text-[var(--accent)]"
          bgClass="bg-[var(--accent)]/10 border-[var(--accent)]/20"
        />
        <DashboardStatTile
          variant="filter"
          active={guideTab === 'json'}
          onClick={() => setGuideTab('json')}
          icon={t('icon_data_object', 'data_object')}
          label={t('wb_guide_tab_json', 'Reference JSON')}
          value="Schema v2"
          colorClass="text-[var(--accent)]"
          bgClass="bg-[var(--accent)]/10 border-[var(--accent)]/20"
        />
      </SidePanelFilterBar>

      {guideTab === 'controls' ? (
        <UniversalGroup
          title={t('wb_guide_tab_controls', 'Visual Controls')}
          icon={t('icon_tune', 'tune')}
          count={controlSpecs.length}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
            {controlSpecs.map((item) => (
              <div
                key={item.typeKey}
                className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 h-full"
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 text-[var(--accent)]">
                      <span className="material-symbols-outlined !text-[15px]">
                        {item.icon}
                      </span>
                    </div>
                    <h4 className="text-xs sm:text-sm font-black text-[var(--text)] leading-snug m-0">
                      {item.title}
                    </h4>
                  </div>
                  <span className={`${VAULT_CHIP_CLASS} font-mono ml-auto`}>
                    <span>{item.typeKey}</span>
                  </span>
                </div>
                <p className="text-xs text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed m-0">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </UniversalGroup>
      ) : (
        <UniversalGroup
          title={t('wb_guide_example_schema_title', 'Schema v2 JSON Template')}
          icon={t('icon_data_object', 'data_object')}
          headerAction={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t('icon_content_copy', 'content_copy')}
                tooltip={t('btn_copy', 'Copy')}
                onClick={handleCopyExample}
              />
            </PanelHeaderGroup>
          }
        >
          <div className="glass-surface rounded-2xl p-4 overflow-x-auto border border-[color-mix(in_srgb,var(--text)_10%,transparent)] font-mono text-xs leading-relaxed custom-scrollbar">
            <pre className="text-[var(--accent)] m-0 whitespace-pre-wrap break-words">
              {exampleJson}
            </pre>
          </div>
        </UniversalGroup>
      )}
    </div>
  );

  if (embedded) {
    return bodyContent;
  }

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t('btn_info', 'Template Guide')}
      subtitle={t('guide_subtitle', 'Schema v2 Reference')}
      icon={t('icon_design_services', 'design_services')}
      iconColorClass="text-[var(--accent)]"
      defaultWidth={820}
      backdropZ="z-[50000]"
      panelZ="z-[50001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t('icon_content_copy', 'content_copy')}
            tooltip={t('btn_copy', 'Copy')}
            onClick={handleCopyExample}
          />
        </PanelHeaderGroup>
      }
    >
      {bodyContent}
    </SidePanel>
  );
};
