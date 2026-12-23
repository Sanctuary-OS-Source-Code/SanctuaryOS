export * from "./shared-components/buttons";
export * from "./shared-components/tabs";
export * from "./shared-components/dropdowns";
export * from "./shared-components/layout";
export * from "./shared-components/alerts";
export * from "./shared-components/versionUtils";
export * from "./shared-components/stringUtils";
export * from "./shared-components/modUtils";
export * from "./shared-components/misc";
export * from "./side-panels/LinkAssetSidePanel";
export {
  UniversalGroup,
  UniversalInput,
  UniversalTextArea,
  UniversalSearch,
  SidePanelAccordion,
  StatBox,
  SidePanelHeroCard,
  SidePanelTitleInput,
  SidePanelPillToggle,
  GlassCheckbox,
} from "./components/universal/UniversalLayout";
export type { GlassCheckboxProps } from "./components/universal/UniversalLayout";
export { VAULT_CHIP_CLASS } from "./shared-components/constants";
export { StatTileCarousel } from "./hub-components/SharedCommandScreenLayout";

declare global {
  interface Window {
    __sanctuaryCache?: {
      nexus: {
        homeStats: any | null;
        recentFeed: any[];
        lastHomeFetch: number;
        nexusItems: any[] | null;
        lastNexusFetch: number;
        assetResultsMap: Record<string, any[]>;
        lastAssetFetch: number;
      };
      globalFeed: {
        posts: any[];
        overviewStats: any | null;
        lastFetch: number;
      };
      support: {
        tickets: any[];
        lastFetch: number;
      };
    };
  }
}

