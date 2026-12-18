import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { SidePanel, SidePanelHeroCard, StatBox, UniversalGroup } from "../shared";
import { SettingsPickerCard } from "../settings-tabs/shared";
import { type SanctuaryCardSize } from "../utils/cardSize";

export function getCardSizeSummaryMeta(
  size: SanctuaryCardSize,
  t: (key: string, fallback?: string) => string
): {
  label: string;
  shortBadge: string;
  desktopCols: string;
  deckMobileCols: string;
} {
  switch (size) {
    case "small":
      return {
        label: t("card_size_small_label", "Small"),
        shortBadge: t("card_size_small_badge", "4 / Row"),
        desktopCols: t("card_size_small_desktop", "4 per row (3 with rail)"),
        deckMobileCols: t("card_size_small_deck", "3 on Deck • 1 on Mobile"),
      };
    case "medium":
      return {
        label: t("card_size_medium_label", "Medium"),
        shortBadge: t("card_size_medium_badge", "3 / Row"),
        desktopCols: t("card_size_medium_desktop", "3 per row (2 with rail)"),
        deckMobileCols: t("card_size_medium_deck", "2-3 on Deck • 1 on Mobile"),
      };
    case "large":
      return {
        label: t("card_size_large_label", "Large"),
        shortBadge: t("card_size_large_badge", "2 / Row"),
        desktopCols: t("card_size_large_desktop", "2 per row"),
        deckMobileCols: t("card_size_large_deck", "2 on Deck • 1 on Mobile"),
      };
    case "auto":
    default:
      return {
        label: t("auto", "Auto"),
        shortBadge: t("card_size_auto_badge", "Responsive"),
        desktopCols: t("card_size_auto_desktop", "Fluid 2-4 per row"),
        deckMobileCols: t("card_size_auto_deck", "2-3 on Deck • 1 on Mobile"),
      };
  }
}

export default function CardSizeSidePanel({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLexicon();
  const cardSize = useStore((state) => state.cardSize);
  const setCardSize = useStore((state) => state.setCardSize);
  const pushStatus = useStore((state) => state.pushStatus);

  const activeMeta = getCardSizeSummaryMeta(cardSize, t);

  const options: {
    id: SanctuaryCardSize;
    title: string;
    shortCode: string;
    chip: string;
    desc: string;
    icon: string;
    desktopCols: string;
    deckMobileCols: string;
  }[] = [
    {
      id: "auto",
      title: t("auto", "Auto"),
      shortCode: "AUTO",
      chip: t("card_size_auto_badge", "Responsive"),
      desc: t(
        "card_size_opt_auto_desc",
        "Automatically adapts card columns to your window width, right-rail command sidebars, Steam Deck (1280x800), and mobile screens."
      ),
      icon: t("icon_auto_awesome_mosaic", "auto_awesome_mosaic"),
      desktopCols: t("card_size_auto_desktop", "Fluid 2-4 per row"),
      deckMobileCols: t("card_size_auto_deck", "2-3 on Deck • 1 on Mobile"),
    },
    {
      id: "small",
      title: t("card_size_small_label", "Small"),
      shortCode: "4x",
      chip: t("card_size_small_badge", "4 / Row"),
      desc: t(
        "card_size_opt_small_desc",
        "High-density 4-card desktop rows across {Vault}, {Nexus}, {Blueprints}, and Hub grids, clamping safely to 3 on Steam Deck and 1 on mobile."
      ),
      icon: t("icon_grid_view", "grid_view"),
      desktopCols: t("card_size_small_desktop", "4 per row (3 with rail)"),
      deckMobileCols: t("card_size_small_deck", "3 on Deck • 1 on Mobile"),
    },
    {
      id: "medium",
      title: t("card_size_medium_label", "Medium"),
      shortCode: "3x",
      chip: t("card_size_medium_badge", "3 / Row"),
      desc: t(
        "card_size_opt_medium_desc",
        "Balanced 3-card desktop rows (2 beside command sidebars) with uniform card height and generous breathing room for badges and previews."
      ),
      icon: t("icon_view_column", "view_column"),
      desktopCols: t("card_size_medium_desktop", "3 per row (2 with rail)"),
      deckMobileCols: t("card_size_medium_deck", "2-3 on Deck • 1 on Mobile"),
    },
    {
      id: "large",
      title: t("card_size_large_label", "Large"),
      shortCode: "2x",
      chip: t("card_size_large_badge", "2 / Row"),
      desc: t(
        "card_size_opt_large_desc",
        "Spacious 2-card showcase rows ideal for large cover art, couch/controller navigation on Steam Deck, and high-readability displays."
      ),
      icon: t("icon_view_agenda", "view_agenda"),
      desktopCols: t("card_size_large_desktop", "2 per row"),
      deckMobileCols: t("card_size_large_deck", "2 on Deck • 1 on Mobile"),
    },
  ];

  const handleSelectSize = (nextSize: SanctuaryCardSize) => {
    if (nextSize === cardSize) return;
    const nextMeta = getCardSizeSummaryMeta(nextSize, t);
    setCardSize(nextSize);
    pushStatus?.(
      `${t("settings_card_size_title", "Card Size")}: ${nextMeta.label} (${nextMeta.shortBadge})`,
      "success"
    );
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("settings_card_size_title", "Card Size")}
      subtitle={t(
        "settings_card_size_desc",
        "Set uniform card grid sizing across {Vault}, {Nexus}, {Blueprints}, Command Centers, and Hub views."
      )}
      icon={t("icon_grid_view", "grid_view")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-full md:w-[680px]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_grid_view", "grid_view")}
          overline={t("settings_cards_dates_section", "Cards & Date Format")}
          title={`${activeMeta.label} • ${activeMeta.shortBadge}`}
          description={t(
            "card_size_hero_desc",
            "Applies consistent row heights and column counts OS-wide while automatically stepping down beside right-hand command rails, on 1280x800 Steam Deck displays, and on mobile phones."
          )}
          badge={activeMeta.shortBadge}
          badgeIcon={t("icon_aspect_ratio", "aspect_ratio")}
          variant="accent"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <StatBox
              label={t("card_size_stat_desktop", "Desktop Layout")}
              value={activeMeta.desktopCols}
              icon={t("icon_desktop_windows", "desktop_windows")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("card_size_stat_handheld", "Steam Deck & Mobile")}
              value={activeMeta.deckMobileCols}
              icon={t("icon_sports_esports", "sports_esports")}
              iconColorClass="text-[var(--accent)]"
            />
          </div>
        </SidePanelHeroCard>

        <UniversalGroup
          title={t("card_size_select_group", "Global Card Grid Presets")}
          icon={t("icon_dashboard_customize", "dashboard_customize")}
          count={options.length}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
            {options.map((opt) => {
              const isSelected = cardSize === opt.id;
              return (
                <SettingsPickerCard
                  key={opt.id}
                  title={opt.title}
                  subtitle={opt.desc}
                  icon={opt.icon}
                  isSelected={isSelected}
                  chipLabel={opt.chip}
                  tileValue={opt.shortCode}
                  rows={[
                    {
                      label: t("card_size_stat_desktop", "Desktop Layout"),
                      value: opt.desktopCols,
                      icon: t("icon_desktop_windows", "desktop_windows"),
                      tone: isSelected ? "accent" : "neutral",
                    },
                    {
                      label: t("card_size_stat_handheld", "Steam Deck & Mobile"),
                      value: opt.deckMobileCols,
                      icon: t("icon_devices", "devices"),
                    },
                  ]}
                  onClick={() => handleSelectSize(opt.id)}
                />
              );
            })}
          </div>
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
