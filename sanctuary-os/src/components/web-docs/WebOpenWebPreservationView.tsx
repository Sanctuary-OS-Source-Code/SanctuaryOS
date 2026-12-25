import { useMemo, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import {
  ActionButton,
  DashboardStatTile,
  PillarInfoCard,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  handleOpenUrl,
} from "../../shared";
import { renderCleanInlineText } from "../release-notes/ReleaseMarkdownViewer";
import { stripDirectiveBuilderComment } from "../../utils/directivesBuilderSchema";

interface ParsedPillarCard {
  num: string;
  title: string;
  statusLabel: string;
  isBoundary: boolean;
  body: string;
  icon: string;
}

interface ParsedCampaignTab {
  id: "internet" | "games";
  tabLabel: string;
  tabTitle: string;
  heroOverline: string;
  heroTitle: string;
  heroDesc: string;
  heroBadge: string;
  heroIcon: string;
  heroVariant: "accent" | "success";
  urlLabel: string;
  urlHref: string;
  groupTitle: string;
  groupSub: string;
  pillars: ParsedPillarCard[];
}

const INTERNET_ICONS = [
  "wifi_off",
  "passkey",
  "shield_lock",
  "code",
  "forum",
];

const GAMES_ICONS = [
  "power_settings_new",
  "history",
  "hub",
  "inventory_2",
  "dns",
];

function stripMdFormatting(raw: string): string {
  return raw
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

function parseCampaignSection(
  sectionMarkdown: string,
  icons: string[]
): { intro: string; urlHref: string; urlLabel: string; pillars: ParsedPillarCard[] } {
  const lines = sectionMarkdown.split(/\r?\n/);
  const introLines: string[] = [];
  const pillars: ParsedPillarCard[] = [];
  let urlHref = "";
  let urlLabel = "";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === "---") continue;

    // Extract campaign URL if present on a line
    const linkMatch = line.match(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/);
    if (linkMatch && !line.startsWith("-")) {
      urlLabel = linkMatch[1].trim();
      urlHref = linkMatch[2].trim();
      const cleanedIntro = stripMdFormatting(
        line.replace(/Campaign reference:\s*/i, "")
      );
      if (cleanedIntro) introLines.push(cleanedIntro);
      continue;
    }

    if (line.startsWith("- ")) {
      const bulletMatch = line.match(/^-\s+\*\*(.+?)\*\*:?\s*(.*)$/);
      if (bulletMatch) {
        const rawHeading = bulletMatch[1].replace(/:$/, "").trim();
        const body = bulletMatch[2].trim();

        // Parse optional "01 • Title (Status)"
        const numMatch = rawHeading.match(/^(\d{1,2})\s*[•\-—]\s*(.+)$/);
        const num = numMatch
          ? numMatch[1].padStart(2, "0")
          : String(pillars.length + 1).padStart(2, "0");
        let rest = numMatch ? numMatch[2].trim() : rawHeading;

        const statusMatch = rest.match(/\(([^)]+)\)\s*$/);
        const statusLabel = statusMatch ? statusMatch[1].trim() : "Built-In";
        if (statusMatch) {
          rest = rest.slice(0, statusMatch.index).trim();
        }

        const isBoundary = /boundary|limit|cannot|honest/i.test(statusLabel);
        const idx = pillars.length;
        pillars.push({
          num,
          title: rest,
          statusLabel,
          isBoundary,
          body,
          icon: icons[idx % icons.length],
        });
      }
      continue;
    }

    if (!line.startsWith("#")) {
      introLines.push(stripMdFormatting(line));
    }
  }

  return {
    intro: introLines.join(" ").trim(),
    urlHref,
    urlLabel,
    pillars,
  };
}

export function WebOpenWebPreservationView({
  markdown,
}: {
  markdown: string;
}) {
  const { t } = useLexicon();
  const [activeTab, setActiveTab] = useState<"internet" | "games">("internet");

  const tabs: ParsedCampaignTab[] = useMemo(() => {
    const cleanMarkdown = stripDirectiveBuilderComment(markdown || "");
    const sections = cleanMarkdown.split(/^##\s+/m).slice(1);
    const internetRaw =
      sections.find((s) => /stop killing the internet/i.test(s.split("\n")[0] || "")) ||
      "";
    const gamesRaw =
      sections.find((s) => /stop killing games/i.test(s.split("\n")[0] || "")) ||
      "";

    const internetParsed = parseCampaignSection(
      internetRaw.split("\n").slice(1).join("\n"),
      INTERNET_ICONS
    );
    const gamesParsed = parseCampaignSection(
      gamesRaw.split("\n").slice(1).join("\n"),
      GAMES_ICONS
    );

    return [
      {
        id: "internet",
        tabLabel: t("openweb_tab_internet_label", "Zero-ID & Open Web"),
        tabTitle: t("openweb_anchor_overline", "Stop Killing the Internet"),
        heroOverline: t("openweb_anchor_overline", "Stop Killing the Internet"),
        heroTitle: t(
          "openweb_anchor_title",
          "Operational Layer, Not a Social Feed"
        ),
        heroDesc:
          internetParsed.intro ||
          t(
            "openweb_drawer_hero_desc",
            "Sanctuary OS shares the core open-web principles of Stop Killing the Internet while choosing Zero-ID and leaving community discussion in your own public squares."
          ),
        heroBadge: t("openweb_internet_badge", "Zero-ID • Open Web"),
        heroIcon: t("icon_public", "public"),
        heroVariant: "accent",
        urlLabel: internetParsed.urlLabel || "stopkillingtheinternet.com",
        urlHref:
          internetParsed.urlHref || "https://www.stopkillingtheinternet.com/",
        groupTitle: t("openweb_group_pillars", "5-Pillar Architectural Response"),
        groupSub: t(
          "openweb_group_pillars_sub",
          "Where Sanctuary OS aligns with open-web protections vs. where we draw the Zero-ID boundary"
        ),
        pillars: internetParsed.pillars,
      },
      {
        id: "games",
        tabLabel: t("skg_tab_games_label", "Preservation & Continuity"),
        tabTitle: t("skg_tab_title", "Stop Killing Games"),
        heroOverline: t("skg_tab_title", "Stop Killing Games"),
        heroTitle: t("skg_hero_title", "Keep Local Builds & Communities Alive"),
        heroDesc:
          gamesParsed.intro ||
          t(
            "skg_hero_desc",
            "Sanctuary OS keeps your local engine always alive offline, protects working states via rollbacks, and keeps communities alive via External Spokes and Static Edge."
          ),
        heroBadge: t("skg_hero_badge", "Always-Alive Tooling"),
        heroIcon: t("icon_sports_esports", "sports_esports"),
        heroVariant: "success",
        urlLabel: gamesParsed.urlLabel || "stopkillinggames.com",
        urlHref: gamesParsed.urlHref || "https://www.stopkillinggames.com/en",
        groupTitle: t(
          "skg_group_title",
          "What We Preserve vs. What We Can't Unlock"
        ),
        groupSub: t(
          "skg_group_sub",
          "Clear line between local preservation & community continuity vs. publisher-locked binaries"
        ),
        pillars: gamesParsed.pillars,
      },
    ];
  }, [markdown, t]);

  const current = tabs.find((tb) => tb.id === activeTab) || tabs[0];

  return (
    <div className="flex flex-col gap-5 w-full pb-10">
      <SidePanelHeroCard
        icon={current.heroIcon}
        overline={current.heroOverline}
        title={current.heroTitle}
        description={current.heroDesc}
        badge={current.heroBadge}
        badgeIcon={
          current.id === "internet"
            ? t("icon_verified_user", "verified_user")
            : t("icon_history", "history")
        }
        variant={current.heroVariant}
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className="text-[11px] font-semibold text-[var(--subtext)] opacity-85">
            {current.id === "internet"
              ? t(
                  "openweb_external_note",
                  "Learn more about the broader open-web digital rights campaign:"
                )
              : t(
                  "skg_external_note",
                  "Learn more about the legislative game preservation campaign:"
                )}
          </span>
          <ActionButton
            variant="glass"
            icon={t("icon_open_in_new", "open_in_new")}
            label={current.urlLabel}
            onClick={() => handleOpenUrl(current.urlHref)}
          />
        </div>
      </SidePanelHeroCard>

      <SidePanelFilterBar className="grid-cols-2 gap-2.5">
        {tabs.map((tb) => (
          <DashboardStatTile
            key={tb.id}
            variant="filter"
            className="!w-full"
            icon={tb.heroIcon}
            label={tb.tabLabel}
            number={tb.tabTitle}
            colorClass={
              tb.id === "internet"
                ? "text-[var(--accent)]"
                : "text-[var(--success)]"
            }
            isActive={activeTab === tb.id}
            onClick={() => setActiveTab(tb.id)}
          />
        ))}
      </SidePanelFilterBar>

      <UniversalGroup
        title={current.groupTitle}
        subtitle={current.groupSub}
        icon={t("icon_checklist", "checklist")}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
          {current.pillars.map((p, idx) => {
            const toneClass = p.isBoundary
              ? "text-[var(--warning)]"
              : "text-[var(--success)]";
            const isLastOdd =
              current.pillars.length % 2 === 1 &&
              idx === current.pillars.length - 1;
            return (
              <PillarInfoCard
                key={`${current.id}_${p.num}_${idx}`}
                icon={t(`icon_${p.icon}`, p.icon)}
                iconColorClass={toneClass}
                title={p.title}
                description={renderCleanInlineText(p.body)}
                footerLeft={`${t("openweb_pillar_label", "Pillar")} ${p.num}`}
                badgeLabel={p.statusLabel}
                badgeIcon={
                  p.isBoundary
                    ? t("icon_policy", "policy")
                    : t("icon_check_circle", "check_circle")
                }
                badgeColorClass={toneClass}
                className={p.isBoundary || isLastOdd ? "sm:col-span-2" : ""}
              />
            );
          })}
        </div>
      </UniversalGroup>
    </div>
  );
}
