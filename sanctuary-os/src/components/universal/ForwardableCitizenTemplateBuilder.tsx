import { useLexicon } from "../../LexiconContext";
import { ActionButton, CustomDropdown } from "../../shared";
import { UniversalGroup } from "./UniversalLayout";
import type { ForwardableBroadcastTemplate } from "../../utils/wayfinderAlertPipeline";

export function ForwardableCitizenTemplateBuilder({
  template,
  onChange,
  onPrefillFromCurrent,
}: {
  template: ForwardableBroadcastTemplate | null;
  onChange: (next: ForwardableBroadcastTemplate | null) => void;
  onPrefillFromCurrent: () => ForwardableBroadcastTemplate;
}) {
  const { t } = useLexicon();

  if (!template) {
    return (
      <UniversalGroup
        icon={t("icon_forward_to_inbox", "forward_to_inbox")}
        title={t(
          "keeper_citizen_template_group_title",
          "{Citizen} {Dispatch} Template (Wayfinder 1-Click Copy)"
        )}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl glass-surface border border-dashed border-[color-mix(in_srgb,var(--text)_16%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] transition-all">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center text-[var(--accent)] shrink-0 mt-0.5">
              <span className="material-symbols-outlined !text-[18px]">
                {t("icon_forward_to_inbox", "forward_to_inbox")}
              </span>
            </div>
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs font-black tracking-wide text-[var(--text)]">
                {t("keeper_attach_citizen_template_title", "Attach Clean {Citizen} Copy")}
              </span>
              <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80 leading-relaxed">
                {t(
                  "keeper_attach_citizen_template_desc",
                  "Write a separate, ready-to-publish {Citizen} post that Spoke Wayfinders can one-click copy into a new {Dispatch} without editing out internal Wayfinder guidance."
                )}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <ActionButton
              variant="glass"
              icon={t("icon_content_paste_go", "content_paste_go")}
              label={t("prefill_from_dispatch_btn", "Prefill from {Dispatch}")}
              onClick={() => onChange(onPrefillFromCurrent())}
            />
            <ActionButton
              variant="accent"
              icon={t("icon_add_circle", "add_circle")}
              label={t("add_citizen_template_btn", "Add Template")}
              onClick={() =>
                onChange({
                  title: "",
                  description: "",
                  content: "",
                  delivery_method: "Alert",
                  category: "Alert",
                  is_urgent: false,
                  action_required: "No Action Required",
                  image_url: "",
                  code_snippet: "",
                })
              }
            />
          </div>
        </div>
      </UniversalGroup>
    );
  }

  const deliveryMethod = template.delivery_method === "Alert" ? "Alert" : "Dispatch";
  const isUrgent = Boolean(template.is_urgent);
  const category = template.category || (deliveryMethod === "Alert" ? "Alert" : "Update");
  const summaryLen = (template.description || "").length;

  return (
    <UniversalGroup
      icon={t("icon_forward_to_inbox", "forward_to_inbox")}
      title={t(
        "keeper_citizen_template_group_title",
        "{Citizen} {Dispatch} Template (Wayfinder 1-Click Copy)"
      )}
      headerAction={
        <div className="flex items-center gap-2">
          <ActionButton
            variant="glass"
            icon={t("icon_sync", "sync")}
            label={t("prefill_from_dispatch_btn", "Prefill from {Dispatch}")}
            className="!px-3 !py-1 !text-[10px] !rounded-xl"
            onClick={() => onChange(onPrefillFromCurrent())}
          />
          <ActionButton
            variant="danger"
            icon={t("icon_delete", "delete")}
            label={t("remove", "Remove")}
            className="!px-3 !py-1 !text-[10px] !rounded-xl"
            onClick={() => onChange(null)}
          />
        </div>
      }
    >
      <div className="flex flex-col gap-3.5 w-full">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
          <div className="flex flex-col gap-1.5 flex-1">
            <label className="text-[9px] font-black text-[var(--subtext)] opacity-70 uppercase tracking-widest ml-1">
              {t("citizen_template_title_lbl", "Template Post Title")}
            </label>
            <input
              value={template.title}
              onChange={(e) => onChange({ ...template, title: e.target.value })}
              placeholder={t(
                "citizen_template_title_ph",
                "Clean {Citizen}-facing headline..."
              )}
              className="w-full h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs font-bold focus:outline-none focus:theme-border-accent transition-all"
            />
          </div>

          <div className="flex flex-col gap-1.5 flex-1">
            <div className="flex justify-between items-center mx-1">
              <label className="text-[9px] font-black text-[var(--subtext)] opacity-70 uppercase tracking-widest">
                {t("post_description", "Short Summary")}
              </label>
              <span
                className={`text-[9px] font-black ${
                  summaryLen >= 250
                    ? "text-[var(--warning)]"
                    : "text-[var(--subtext)] opacity-60"
                }`}
              >
                {summaryLen}/250
              </span>
            </div>
            <input
              maxLength={250}
              value={template.description || ""}
              onChange={(e) => onChange({ ...template, description: e.target.value })}
              placeholder={t("post_description_ph", "Brief summary shown on cards...")}
              className="w-full h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs font-bold focus:outline-none focus:theme-border-accent transition-all"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 w-full">
          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black text-[var(--subtext)] opacity-70 uppercase tracking-widest ml-1">
              {t("trans_type", "Transmission Type")}
            </label>
            <div className="h-11">
              <CustomDropdown
                disableTint={true}
                searchable={false}
                value={
                  deliveryMethod === "Dispatch"
                    ? "Dispatch"
                    : isUrgent
                      ? "UrgentAlert"
                      : "Alert"
                }
                onChange={(v: string[]) => {
                  const mode = v[0];
                  if (mode === "Dispatch") {
                    onChange({
                      ...template,
                      delivery_method: "Dispatch",
                      is_urgent: false,
                      category: ["Alert", "Game Version Alert", "Malware Alert", "Artifact Alert"].includes(
                        category
                      )
                        ? "Update"
                        : category,
                    });
                  } else if (mode === "UrgentAlert") {
                    onChange({
                      ...template,
                      delivery_method: "Alert",
                      is_urgent: true,
                      category: ["Update", "Information", "Event"].includes(category)
                        ? "Alert"
                        : category,
                    });
                  } else {
                    onChange({
                      ...template,
                      delivery_method: "Alert",
                      is_urgent: false,
                      category: ["Update", "Information", "Event"].includes(category)
                        ? "Alert"
                        : category,
                    });
                  }
                }}
                options={[
                  { id: "Dispatch", label: t("dispatch", "Dispatch") },
                  { id: "Alert", label: t("standard_alert", "Standard Alert") },
                  { id: "UrgentAlert", label: t("urgent_alert", "Urgent Alert") },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black text-[var(--subtext)] opacity-70 uppercase tracking-widest ml-1">
              {t("category", "Category")}
            </label>
            <div className="h-11">
              <CustomDropdown
                disableTint={true}
                searchable={true}
                allowCustom={true}
                value={category}
                onChange={(v: string[]) =>
                  onChange({ ...template, category: v[0] || "Update" })
                }
                options={
                  deliveryMethod === "Alert"
                    ? [
                        { id: "Alert", label: t("category_alert", "Alert") },
                        {
                          id: "Game Version Alert",
                          label: t("category_game_version_alert", "Game Version Alert"),
                        },
                        {
                          id: "Malware Alert",
                          label: t("category_malware_alert", "Malware Alert"),
                        },
                        {
                          id: "Artifact Alert",
                          label: t("category_artifact_alert", "{Mod} Alert"),
                        },
                      ]
                    : [
                        { id: "Update", label: t("category_update", "Update") },
                        { id: "Information", label: t("category_info", "Information") },
                        { id: "Event", label: t("category_event", "Event") },
                      ]
                }
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black text-[var(--subtext)] opacity-70 uppercase tracking-widest ml-1">
              {t("action_required", "Action Required")}
            </label>
            <div className="h-11">
              <CustomDropdown
                disableTint={true}
                searchable={true}
                allowCustom={true}
                value={template.action_required || "No Action Required"}
                onChange={(v: string[]) =>
                  onChange({
                    ...template,
                    action_required: v[0] || "No Action Required",
                  })
                }
                options={[
                  {
                    id: "No Action Required",
                    label: t("dispatch_action_none", "No Action Required"),
                  },
                  {
                    id: "Review Required",
                    label: t("dispatch_action_review", "Review Required"),
                  },
                  {
                    id: "Review Prior to Updating",
                    label: t(
                      "dispatch_action_review_prior",
                      "Review Prior to Updating"
                    ),
                  },
                  {
                    id: "Update Required",
                    label: t("dispatch_action_update", "Update Required"),
                  },
                  {
                    id: "Global Alerts - Elevated Malware Risk",
                    label: t(
                      "dispatch_action_elevated_malware",
                      "Global Alerts - Elevated Malware Risk"
                    ),
                  },
                ]}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-[9px] font-black text-[var(--subtext)] opacity-70 uppercase tracking-widest ml-1">
            {t("citizen_template_body_lbl", "Template Markdown Body (Copied Cleanly for {Citizens})")}
          </label>
          <textarea
            value={template.content}
            onChange={(e) => onChange({ ...template, content: e.target.value })}
            rows={8}
            placeholder={t(
              "citizen_template_body_ph",
              "Write the clean {Citizen}-ready announcement in Markdown. Wayfinders can publish this directly with zero edits or customize it for their Spoke..."
            )}
            className="w-full min-h-[190px] p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus:border-[var(--accent)] text-xs sm:text-sm text-[var(--text)] font-sans leading-relaxed outline-none resize-y custom-scrollbar"
          />
        </div>
      </div>
    </UniversalGroup>
  );
}
