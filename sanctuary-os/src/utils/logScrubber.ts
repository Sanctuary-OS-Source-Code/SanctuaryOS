import {
  matchExceptionRules,
  normalizeRuleSeverity,
  SchemaExceptionRule,
} from "../components/exception-rules/ruleStoreAndMatcher";
import { getExtensionRegex } from "../shared-components/modUtils";
import { useStore } from "../store";

export const REDACTED_TOKEN = "[REDACTED BY SANCTUARY]";
export const REDACTED_HEX_SESSION_TOKEN = "000000000000000000000000";
export const STRIPPED_RAM_DUMP_TOKEN = "[BINARY_RAM_DUMP_STRIPPED_BY_SANCTUARY]";
export const STRIPPED_SCREENSHOT_TOKEN = "[BINARY_SCREENSHOT_STRIPPED_BY_SANCTUARY]";

export interface ScrubbedRealLogFile {
  file_name: string;
  fileName?: string;
  content: string;
  modified_epoch?: number;
}

/**
 * Scrubs any user-identifying information (GUIDs, session/desync IDs, OS usernames in file paths,
 * machine/host names, Windows SIDs, and email addresses) from any log string.
 * - `<sessionid>` and `<desyncid>` are replaced with 24 hex zeroes (`000000000000000000000000`)
 *   so external XML tools and regex parsers expecting `<desyncid>[0-9a-f]+</desyncid>` remain 100% compatible.
 * - Machine/user identifiers (`GUID`, `<guid>`, `C:\Users\<Username>\`, `/Users/<Username>/`, etc.)
 *   are replaced with `[REDACTED BY SANCTUARY]`.
 */
export function scrubLogUserData(rawText?: string | null): string {
  if (!rawText) return "";
  let text = String(rawText);

  // 0a. Strip XML binary process RAM / MiniDump blocks (both closed and truncated/unclosed tags)
  text = text.replace(
    /<(memdump|minidump|memorydump|coredump|heapdump)(?:\s[^>]*)?>[\s\S]*?(?:<\/\1>|$)/gi,
    `<$1>${STRIPPED_RAM_DUMP_TOKEN}</$1>`
  );

  // 0b. Strip XML inline crash screenshot / frame blocks (both closed and truncated/unclosed tags)
  text = text.replace(
    /<(screenshot|crashscreenshot)(?:\s[^>]*)?>[\s\S]*?(?:<\/\1>|$)/gi,
    `<$1>${STRIPPED_SCREENSHOT_TOKEN}</$1>`
  );

  // 0c. Strip inline Base64 image data URIs in HTML/JSON crash payloads
  text = text.replace(
    /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\r\n]{128,}/gi,
    STRIPPED_SCREENSHOT_TOKEN
  );

  // 0d. Strip standalone Base64 zlib (eNr/eNo/eNp/eJ/eAE), gzip (H4sIA), or Windows MDMP (TURNUA) binary dumps
  text = text.replace(
    /(?<![A-Za-z0-9+/])(?:eN[A-Za-z0-9+/]|eJ[A-Za-z0-9+/]|eAE[A-Za-z0-9+/]|H4sIA|TURNUA)(?:[A-Za-z0-9+/]{120,}={0,2}|[A-Za-z0-9+/]{56,}(?:\r?\n[A-Za-z0-9+/]{56,})+\r?\n?[A-Za-z0-9+/]{0,76}={0,2})/g,
    STRIPPED_RAM_DUMP_TOKEN
  );

  // 1. Scrub GUID: <UUID/Hex> (e.g., GUID: BC7AFD5D-ECE9-11EF-BE02-E6D1369926EE&#13; &#10;</desyncdata></report>)
  text = text.replace(
    /\b(GUID\s*[:=]\s*)\{?[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\}?/gi,
    `$1${REDACTED_TOKEN}`
  );
  text = text.replace(
    /\b(GUID\s*[:=]\s*)\{?[0-9a-fA-F-]{12,}\}?/gi,
    `$1${REDACTED_TOKEN}`
  );

  // 2a. Scrub <sessionid> and <desyncid> with 24 hex zeroes for strict XML hex parser compatibility
  text = text.replace(
    /<(sessionid|desyncid)>([^<]*)<\/\1>/gi,
    `<$1>${REDACTED_HEX_SESSION_TOKEN}</$1>`
  );

  // 2b. Scrub machine/user XML identifying tags
  text = text.replace(
    /<(guid|userid|machineid|computername|devicename|systemname|userdomain|accountid|username|hostname|ip|ipaddress|macaddress)>([^<]*)<\/\1>/gi,
    `<$1>${REDACTED_TOKEN}</$1>`
  );

  // 3. Scrub Windows, macOS, Linux, SteamOS, WSL, URL-encoded, and JSON-escaped file paths containing the Username
  text = text.replace(
    /((?:[A-Za-z]:|drive_c)?(?:\\{1,4}|\/|%5[cC]|%2[fF])Users(?:\\{1,4}|\/|%5[cC]|%2[fF]))(?!\[REDACTED BY SANCTUARY\])([^\\/\r\n"'<>|&%]+)((?:\\{1,4}|\/|%5[cC]|%2[fF])?)/gi,
    `$1${REDACTED_TOKEN}$3`
  );

  // Matches Linux /home/<Username>/ and /var/home/<Username>/ (including JSON-escaped or URL-encoded slashes)
  text = text.replace(
    /((?:^|[\s"'=(])(?:\/var)?(?:\/|%2[fF])home(?:\/|%2[fF]))(?!\[REDACTED BY SANCTUARY\])([^\\/\r\n"'<>|&%]+)((?:\/|%2[fF])?)/gi,
    `$1${REDACTED_TOKEN}$3`
  );

  // Matches Linux /run/media/<Username>/ and /media/<Username>/ (preserving raw block devices like mmcblk0p1 or sdX)
  text = text.replace(
    /((?:^|[\s"'=(])(?:\/run)?\/media\/)(?!\[REDACTED BY SANCTUARY\]|mmcblk\d+|sd[a-z]\d*|nvme\d+)(?!\s)([^\\/\r\n"'<>|&]+)(\/)/gi,
    `$1${REDACTED_TOKEN}$3`
  );

  // Matches Windows legacy Documents and Settings\<Username>\
  text = text.replace(
    /((?:[A-Za-z]:)?(?:\\{1,2}|\/)Documents and Settings(?:\\{1,2}|\/))(?!\[REDACTED BY SANCTUARY\])([^\\/\r\n"'<>|&]+)((?:\\{1,2}|\/)?)/gi,
    `$1${REDACTED_TOKEN}$3`
  );

  // Matches OneDrive - <Personal/Org Name>, Dropbox (<Personal/Team Name>), Nextcloud (<Name>), GoogleDrive-<Account>, and macOS /Volumes/<DriveName>
  text = text.replace(
    /(OneDrive\s*-\s*)(?!\[REDACTED BY SANCTUARY\])([^\\/\r\n"'<>|&]+)/gi,
    `$1${REDACTED_TOKEN}`
  );
  text = text.replace(
    /((?:Dropbox|Nextcloud)\s*\()(?!\[REDACTED BY SANCTUARY\])([^)\r\n"'<>]+)(\))/gi,
    `$1${REDACTED_TOKEN}$3`
  );
  text = text.replace(
    /(GoogleDrive-)(?!\[REDACTED BY SANCTUARY\])([^\\/\r\n"'<>|&\s]+)/gi,
    `$1${REDACTED_TOKEN}`
  );
  text = text.replace(
    /((?:^|[\s"'=(])\/Volumes\/)(?!\[REDACTED BY SANCTUARY\]|Macintosh HD(?:\/|$))([^\\/\r\n"'<>|&]+)(\/)/gi,
    `$1${REDACTED_TOKEN}$3`
  );

  // Matches Windows UNC machine shares \\<HostName>\<Share> (excluding \\?\, \\.\, \\localhost\, \\Users\)
  text = text.replace(
    /(^|[\s"'=(])(\\\\)(?!\[REDACTED BY SANCTUARY\]|\?\\|\.\\|localhost\\|users\\)([A-Za-z0-9._$-]{2,64})(\\)/gi,
    `$1$2${REDACTED_TOKEN}$4`
  );

  // 4a. Scrub explicit user/machine/network/environment/token key-value pairs in config and diagnostic logs
  text = text.replace(
    /\b(User\s*Name|Username|OS\s*User|Current\s*User|Logged(?:\s*In)?\s*User|Registered\s*Owner|Registered\s*Organization|Account\s*Name|Profile\s*Name|Computer\s*Name|Machine\s*Name|Device\s*Name|System\s*Name|PC\s*Name|Node\s*Name|Host\s*Name|Hostname|Local\s*Host\s*Name|Bonjour\s*Name|Workstation(?:\s*Name)?|NetBIOS(?:\s*Name)?|User\s*Domain|USERDOMAIN|USERDNSDOMAIN|Logon\s*Server|LOGONSERVER|COMPUTERNAME|USERPROFILE|HOMEPATH|APPDATA|LOCALAPPDATA|Machine\s*Id|Hardware\s*Id|HWID|Device\s*Id|Account\s*Id|Steam\s*Id|EA\s*Id|Origin\s*Id|Epic\s*Id|GOG\s*Id|Discord\s*Id|Xbox\s*Id|PSN\s*Id|Session\s*Id|Access\s*Token|Refresh\s*Token|Auth\s*Token|Bearer\s*Token|Session\s*Token|Client\s*IP|Remote\s*IP|Public\s*IP|Local\s*IP|IP\s*Address|MAC\s*Address)\s*([:=])\s*(?!\[REDACTED BY SANCTUARY\])([^\r\n,;<>]+)/gi,
    `$1$2 ${REDACTED_TOKEN}`
  );

  // 4b. Scrub Windows auto-generated hostnames (DESKTOP-XXXXXXX, LAPTOP-XXXXXXX, WIN-XXXXXXX), macOS Bonjour hostnames, and possessive personal device names
  text = text.replace(
    /\b(?:DESKTOP|LAPTOP|WIN|MININT|WORKSTATION)-[A-Z0-9]{4,15}\b/g,
    REDACTED_TOKEN
  );
  text = text.replace(
    /\b[A-Za-z0-9._-]+-(?:MacBook(?:-Pro|-Air)?|iMac|Mac-mini|Mac-Studio|Mac-Pro)(?:\.local)?\b/gi,
    REDACTED_TOKEN
  );
  text = text.replace(
    /\b[A-Z][A-Za-z0-9_-]{1,30}(?:'s|’s)\s+(?:PC|Computer|Desktop|Laptop|Workstation|MacBook(?:\s+(?:Pro|Air))?|iMac|Mac(?:\s+(?:mini|Studio|Pro))?)\b/g,
    REDACTED_TOKEN
  );

  // 5. Scrub Windows Security Identifiers (SIDs), Valve SteamID64 / Steam3 / userdata paths, Launcher CLI auth flags, and raw JWT / API / URL tokens
  text = text.replace(/\bS-1-5-21(?:-\d+){3,}\b/g, REDACTED_TOKEN);
  text = text.replace(/\b7656119\d{10}\b/g, REDACTED_TOKEN);
  text = text.replace(/\[U:1:\d+\]/g, REDACTED_TOKEN);
  text = text.replace(
    /((?:\\{1,4}|\/)userdata(?:\\{1,4}|\/))\d{4,12}((?:\\{1,4}|\/))/gi,
    `$1${REDACTED_TOKEN}$2`
  );
  text = text.replace(
    /(-(?:epicuserid|epicusername|AUTH_LOGIN|AUTH_PASSWORD|epicportal| accessToken)|--(?:accessToken|uuid|sessionId))(\s*[:=]|\s+)(?!\[REDACTED BY SANCTUARY\])([^\s"'<>]+)/gi,
    `$1$2${REDACTED_TOKEN}`
  );
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    REDACTED_TOKEN
  );
  text = text.replace(
    /\b(?:gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,}|glpat-[A-Za-z0-9_-]{16,}|sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{16,}|spk_gw_[A-Za-z0-9]{20,}|sk_(?:live|test)_[A-Za-z0-9]{16,})\b/g,
    REDACTED_TOKEN
  );
  text = text.replace(
    /(\bAuthorization\s*:\s*Bearer\s+)(?!\[REDACTED BY SANCTUARY\])([^\s"'<>]+)/gi,
    `$1${REDACTED_TOKEN}`
  );
  text = text.replace(
    /([?&](?:token|access_token|refresh_token|api_key|apikey|auth_token|sig|signature|X-Amz-Signature|X-Amz-Credential)=)(?!\[REDACTED)([^&\s"'<>]+)/gi,
    `$1${REDACTED_TOKEN}`
  );

  // 6. Scrub email addresses in logs
  text = text.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    REDACTED_TOKEN
  );

  // 7. Scrub MAC addresses (6 pairs of hex digits separated by colons or hyphens)
  text = text.replace(
    /\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b|\b(?:[0-9A-Fa-f]{2}-){5}[0-9A-Fa-f]{2}\b/g,
    REDACTED_TOKEN
  );

  // 8. Scrub IPv4 addresses (valid 0-255 octets) when not part of a version/build string (e.g. v1.2.3.4 or GameVersion: 1.110.311.1020)
  text = text.replace(
    /(?<![vV]|[vV]ersion\s*[:=]?\s*|[bB]uild\s*[:=]?\s*|[pP]atch\s*[:=]?\s*|[.\d])\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?::\d{2,5})?\b(?![.\d])/g,
    (match, offset, fullStr) => {
      const prefix = String(fullStr).slice(Math.max(0, offset - 28), offset).toLowerCase();
      if (/(?:version|ver|build|patch|release|client|game|mod|v)\s*[:=]?\s*$/i.test(prefix)) {
        return match;
      }
      return REDACTED_TOKEN;
    }
  );

  // 9. Scrub IPv6 addresses (full 8-group, all RFC-4291 compressed :: multi-group variants, and %zone suffixes)
  text = text.replace(
    /\b(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?::[0-9a-fA-F]{1,4}){1,6}|:(?::[0-9a-fA-F]{1,4}){1,7})(?:%[0-9A-Za-z._-]+)?\b/g,
    REDACTED_TOKEN
  );

  return text;
}

/**
 * Returns a UTC hour-bucketed ISO-8601 timestamp (`YYYY-MM-DDTHH:00Z`) so diagnostic bundles
 * never leak local OS timezone/locale formatting or sub-hour correlation timestamps.
 */
export function formatZeroPiiUtcHourTimestamp(date: Date = new Date()): string {
  return `${date.toISOString().slice(0, 13)}:00Z`;
}

/**
 * Quantizes browser/window viewport dimensions into 4 coarse display classes
 * (`<=768px Mobile`, `<=1440px HD`, `<=2160px QHD`, `>2160px UHD`) so exact pixel
 * dimensions cannot be used to fingerprint citizen displays across tickets.
 */
export function quantizeZeroPiiViewportClass(
  width: number = typeof window !== "undefined" ? window.innerWidth : 1280,
  height: number = typeof window !== "undefined" ? window.innerHeight : 720
): string {
  const effectiveWidth = Math.max(Number(width) || 0, Math.min(Number(width) || 0, Number(height) || 0));
  if (effectiveWidth <= 768) return "<=768px Mobile";
  if (effectiveWidth <= 1440) return "<=1440px HD";
  if (effectiveWidth <= 2160) return "<=2160px QHD";
  return ">2160px UHD";
}

/**
 * Converts scrubbed log text into clean, human-readable multi-line text for the UI Execution Logs box
 * and the bottom section of `Lab_Report_#.txt` by replacing `&#13;&#10;` / `&#13; &#10;` XML entities
 * with real `\n` line breaks while leaving `extractCleanRealLogContent` untouched for raw XML exports.
 */
export function formatHumanReadableLogText(rawText?: string | null): string {
  if (!rawText) return "";
  return scrubLogUserData(rawText)
    .replace(/&#13;\s*&#10;|&#x0?[dD];\s*&#x0?[aA];/g, "\n")
    .replace(/&#10;|&#x0?[aA];/g, "\n")
    .replace(/&#13;|&#x0?[dD];/g, "\n")
    .replace(/&#0?9;/g, "\t")
    .replace(/(<\/report>)(?=<report>)/gi, "$1\n");
}

/**
 * Strips any internal Sanctuary prefix ("⚠️ EXCEPTION DETECTED:") or outer Lab Report header
 * and returns the pure, scrubbed real game log content
 * with XML entities (`&#13;&#10;`) preserved for external XML parsers.
 */
export function extractCleanRealLogContent(rawSnippet?: string | null): string {
  if (!rawSnippet) return "";
  let text = String(rawSnippet);
  const execMarker = "--- EXECUTION LOG (SCRUBBED BY SANCTUARY) ---";
  const markerIdx = text.lastIndexOf(execMarker);
  if (markerIdx >= 0) {
    text = text.slice(markerIdx + execMarker.length).replace(/^\r?\n/, "");
  }
  const cleaned = text.replace(
    /^(?:⚠️\s*)?EXCEPTION DETECTED(?:\s*\[[^\]]*\])?:\s*/i,
    ""
  );
  return scrubLogUserData(cleaned);
}

/**
 * Infers a sensible real log filename from activeGameSchema.exception_logs
 * when saving the companion real game log alongside Lab_Report_#.txt.
 */
export function inferRealLogFileName(
  logText?: string | null,
  explicitFileName?: string,
  activeGameSchema?: any
): string {
  if (explicitFileName && explicitFileName.trim()) {
    return explicitFileName.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  }
  const schemaLogNames: string[] = Array.isArray(activeGameSchema?.exception_logs)
    ? activeGameSchema.exception_logs
        .map((entry: any) => {
          const raw =
            typeof entry === "string"
              ? entry
              : entry?.file_name || entry?.exact_name || entry?.pattern || "";
          const cleaned = String(raw || "")
            .trim()
            .replace(/[*?]/g, "");
          return cleaned;
        })
        .filter((s: string) => Boolean(s) && /\.[a-z0-9]+$/i.test(s))
    : [];

  const sanitize = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const lower = (logText || "").toLowerCase();
  if (lower.includes("uiexception") || lower.includes("widgets.") || lower.includes("actionscript")) {
    const uiMatch = schemaLogNames.find((n) => n.toLowerCase().includes("ui"));
    return sanitize(uiMatch || "ui_exception.log");
  }
  if (lower.includes("crash") && !lower.includes("<desyncdata>")) {
    const crashMatch = schemaLogNames.find((n) => n.toLowerCase().includes("crash"));
    return sanitize(crashMatch || "crash.log");
  }
  const primaryMatch =
    schemaLogNames.find(
      (n) => !n.toLowerCase().includes("ui") && !n.toLowerCase().includes("crash")
    ) || schemaLogNames[0];
  return sanitize(primaryMatch || "exception.log");
}

/**
 * Returns a stable 1-based report number (#) for a given report so filenames are saved as Lab_Report_#.txt.
 */
export function resolveLabReportNumber(report: any, allReports: any[] = []): number {
  if (typeof report?.reportNumber === "number" && report.reportNumber > 0) {
    return report.reportNumber;
  }
  if (Array.isArray(allReports) && allReports.length > 0 && report) {
    // Oldest report is #1, newest report is #N (strictly chronological by timestamp)
    const chronological = allReports
      .map((r, originalIdx) => ({ r, originalIdx }))
      .sort((a, b) => {
        const ta = new Date(a.r?.time || 0).getTime();
        const tb = new Date(b.r?.time || 0).getTime();
        const validA = Number.isFinite(ta) ? ta : 0;
        const validB = Number.isFinite(tb) ? tb : 0;
        if (validA !== validB) return validA - validB;
        return b.originalIdx - a.originalIdx;
      })
      .map((item) => item.r);
    const idx = chronological.findIndex(
      (r) =>
        (report.id && r?.id === report.id) ||
        (report.sessionKey && r?.sessionKey === report.sessionKey)
    );
    if (idx >= 0) {
      return idx + 1;
    }
    return allReports.length;
  }
  try {
    const rawCounter = parseInt(localStorage.getItem("sanctuary_lab_report_counter") || "0", 10);
    const next = (Number.isFinite(rawCounter) ? rawCounter : 0) + 1;
    localStorage.setItem("sanctuary_lab_report_counter", String(next));
    return next;
  } catch {
    return 1;
  }
}

export interface BuildLabReportOptions {
  reportNumber: number;
  mod?: any;
  targetMod?: any;
  errorFound?: boolean;
  verified?: boolean;
  time?: string;
  date?: string;
  selectedVersion?: string;
  gameVersion?: string;
  logSnippet?: string;
  rawLogText?: string;
  conflictTarget?: any;
  stagedExtras?: any[];
  conflictExtras?: any[];
  missingDeps?: any[];
  linkedFiles?: string[];
  matchedRules?: SchemaExceptionRule[];
  activeGameSchema?: any;
  modList?: any[];
}

function normalizeBaseKey(raw: string): string {
  return (raw || "")
    .split(/[\\/]/)
    .pop()!
    .replace(/\.[a-z0-9]{2,12}$/i, "")
    .replace(/[_-\s]+scripts?$/i, "")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
}

const objectBaseKeyCache = new WeakMap<object, string>();

function getModBaseKey(m: any): string {
  if (!m) return "";
  if (typeof m === "string") return normalizeBaseKey(m);
  if (typeof m === "object") {
    const cached = objectBaseKeyCache.get(m);
    if (cached !== undefined) return cached;
    const computed = normalizeBaseKey(m.displayName || m.name || "");
    objectBaseKeyCache.set(m, computed);
    return computed;
  }
  return "";
}

interface ModListIndex {
  nonVirtuals: any[];
  byHash: Map<string, any>;
  byId: Map<string, any>;
  byLowerName: Map<string, any>;
  byStrippedLowerName: Map<string, any>;
  siblingsByFamilyId: Map<string, any[]>;
  siblingsByBaseKey: Map<string, any[]>;
  nonVirtualsByFamilyId: Map<string, any[]>;
  nonVirtualsByBaseKey: Map<string, any[]>;
  versionByMod: WeakMap<object, string>;
  resolvedByMod: WeakMap<object, any>;
}

const modListIndexCache = new WeakMap<any[], ModListIndex>();

function pushToMapList(map: Map<string, any[]>, key: string, item: any) {
  if (!key) return;
  let arr = map.get(key);
  if (!arr) {
    arr = [];
    map.set(key, arr);
  }
  arr.push(item);
}

function getModListIndex(modList?: any[]): ModListIndex | null {
  if (!Array.isArray(modList) || modList.length === 0) return null;
  const existing = modListIndexCache.get(modList);
  if (existing) return existing;

  const nonVirtuals: any[] = [];
  const byHash = new Map<string, any>();
  const byId = new Map<string, any>();
  const byLowerName = new Map<string, any>();
  const byStrippedLowerName = new Map<string, any>();
  const siblingsByFamilyId = new Map<string, any[]>();
  const siblingsByBaseKey = new Map<string, any[]>();
  const nonVirtualsByFamilyId = new Map<string, any[]>();
  const nonVirtualsByBaseKey = new Map<string, any[]>();

  for (let i = 0; i < modList.length; i++) {
    const item = modList[i];
    if (!item || typeof item !== "object") continue;

    const isVirtual =
      Boolean(item.isVirtual) || String(item.hash || "").startsWith("virtual_");
    const baseKey = getModBaseKey(item);
    if (baseKey) {
      pushToMapList(siblingsByBaseKey, baseKey, item);
    }

    const famKeys = new Set<string>();
    if (item.familyId) famKeys.add(String(item.familyId));
    if (item.baseFamilyId) famKeys.add(String(item.baseFamilyId));
    if (item.dbId) famKeys.add(String(item.dbId));
    if (item.hash) famKeys.add(String(item.hash).replace(/^virtual_/, ""));
    famKeys.forEach((fk) => {
      if (fk) pushToMapList(siblingsByFamilyId, fk, item);
    });

    if (!isVirtual) {
      nonVirtuals.push(item);
      if (item.hash && !byHash.has(String(item.hash))) {
        byHash.set(String(item.hash), item);
      }
      if (item.id && !byId.has(String(item.id))) {
        byId.set(String(item.id), item);
      }
      if (item.name) {
        const lowerName = String(item.name).toLowerCase();
        if (!byLowerName.has(lowerName)) {
          byLowerName.set(lowerName, item);
        }
        const leaf = lowerName.split(/[\\/]/).pop();
        if (leaf && !byLowerName.has(leaf)) {
          byLowerName.set(leaf, item);
        }
        const stripped = lowerName.replace(/\.[a-z0-9]{2,12}$/i, "");
        if (stripped && !byStrippedLowerName.has(stripped)) {
          byStrippedLowerName.set(stripped, item);
        }
      }
      if (baseKey) {
        pushToMapList(nonVirtualsByBaseKey, baseKey, item);
      }
      const nvFamKeys = new Set<string>();
      if (item.familyId) nvFamKeys.add(String(item.familyId));
      if (item.baseFamilyId) nvFamKeys.add(String(item.baseFamilyId));
      if (item.dbId) nvFamKeys.add(String(item.dbId));
      nvFamKeys.forEach((fk) => {
        if (fk) pushToMapList(nonVirtualsByFamilyId, fk, item);
      });
    }
  }

  const built: ModListIndex = {
    nonVirtuals,
    byHash,
    byId,
    byLowerName,
    byStrippedLowerName,
    siblingsByFamilyId,
    siblingsByBaseKey,
    nonVirtualsByFamilyId,
    nonVirtualsByBaseKey,
    versionByMod: new WeakMap<object, string>(),
    resolvedByMod: new WeakMap<object, any>(),
  };
  modListIndexCache.set(modList, built);
  return built;
}

/**
 * Determines the file extension tag for a mod from the active GameSchema.
 */
export function getModExtensionLabel(
  m: any,
  activeGameSchema?: any,
  modList?: any[],
  companionMods?: any[]
): string {
  const supportedExts: string[] = Array.isArray(activeGameSchema?.extensions?.supported)
    ? activeGameSchema.extensions.supported.map((e: string) =>
        String(e).replace(/^\./, "").toLowerCase()
      )
    : [];
  const scriptExts: string[] = Array.isArray(activeGameSchema?.extensions?.scripts)
    ? activeGameSchema.extensions.scripts.map((e: string) =>
        String(e).replace(/^\./, "").toLowerCase()
      )
    : [];

  const defaultPkgExt =
    supportedExts.find((e) => !scriptExts.includes(e) && !e.includes("script")) ||
    supportedExts[0] ||
    "mod";
  const defaultScriptExt =
    scriptExts[0] || supportedExts.find((e) => e.includes("script")) || "script";

  if (!m) return defaultPkgExt;

  const detectOwnExt = (): string | null => {
    if (typeof m === "string") {
      const extMatch = m.match(/\.([a-z0-9]{2,12})$/i);
      if (
        extMatch &&
        (supportedExts.includes(extMatch[1].toLowerCase()) ||
          scriptExts.includes(extMatch[1].toLowerCase()) ||
          supportedExts.length === 0)
      ) {
        return extMatch[1].toLowerCase();
      }
      if (/script/i.test(m)) return defaultScriptExt;
      return null;
    }

    // 1. Explicit file_extension property
    if (typeof m.file_extension === "string" && m.file_extension.trim()) {
      const cleanExt = m.file_extension.trim().replace(/^\./, "").toLowerCase();
      if (cleanExt) return cleanExt;
    }

    // 2. Check direct file paths / names for a known extension
    const pathCandidates = [m.physical_path, m.path, m.name, m.fileName];
    for (const cand of pathCandidates) {
      if (typeof cand === "string" && cand.trim()) {
        const extMatch = cand.trim().match(/\.([a-z0-9]{2,12})$/i);
        if (extMatch) {
          const ext = extMatch[1].toLowerCase();
          if (
            supportedExts.includes(ext) ||
            scriptExts.includes(ext) ||
            supportedExts.length === 0
          ) {
            return ext;
          }
        }
      }
    }

    // 3. Check folder_structure if present
    if (m.folder_structure) {
      try {
        const parsed =
          typeof m.folder_structure === "string"
            ? JSON.parse(m.folder_structure)
            : m.folder_structure;
        if (Array.isArray(parsed)) {
          const flatFiles = parsed.map((item: any) =>
            typeof item === "string" ? item : item?.name || item?.path || ""
          );
          const matchedScriptFileExt = flatFiles
            .map((f: string) => String(f).match(/\.([a-z0-9]{2,12})$/i)?.[1]?.toLowerCase() || "")
            .find((ext: string) => Boolean(ext) && scriptExts.includes(ext));
          if (matchedScriptFileExt) {
            return matchedScriptFileExt;
          }
          if (flatFiles.some((f: string) => /script/i.test(f))) {
            return defaultScriptExt;
          }
          for (const f of flatFiles) {
            const mExt = String(f).match(/\.([a-z0-9]{2,12})$/i);
            if (mExt && supportedExts.includes(mExt[1].toLowerCase())) {
              return mExt[1].toLowerCase();
            }
          }
        }
      } catch {}
    }

    // 4. Check if name/displayName/type indicates a script twin
    const rawIdentity = `${m.name || ""} ${m.displayName || ""} ${m.physical_path || ""} ${m.type || ""} ${m.category || ""}`.toLowerCase();
    if (
      /[_-\s]scripts?\b/i.test(m.name || "") ||
      /[_-\s]scripts?\b/i.test(m.displayName || "") ||
      scriptExts.some((se) => Boolean(se) && rawIdentity.includes(se)) ||
      String(m.type || "").toLowerCase() === "script"
    ) {
      return defaultScriptExt;
    }

    // 5. If modList is provided, check matching non-virtual entry via O(1) index
    const idx = getModListIndex(modList);
    if (idx) {
      const matched =
        (m.hash && idx.byHash.get(String(m.hash))) ||
        (m.id && idx.byId.get(String(m.id))) ||
        (m.name && idx.byLowerName.get(String(m.name).toLowerCase()));
      if (matched && matched !== m) {
        return getModExtensionLabel(matched, activeGameSchema);
      }
    }

    return null;
  };

  const ownExt = detectOwnExt();

  // If companionMods (stagedExtras) has a twin with the same base name, ensure Subject & Injected twin have complementary extensions
  if (Array.isArray(companionMods) && companionMods.length > 0 && typeof m !== "string") {
    const targetKey = getModBaseKey(m);
    const twinCompanion = companionMods.find((c: any) => {
      if (!c || c === m) return false;
      const cKey = getModBaseKey(c);
      return Boolean(targetKey && cKey && targetKey === cKey);
    });
    if (twinCompanion) {
      const compExt = getModExtensionLabel(
        twinCompanion,
        activeGameSchema,
        modList
      );
      if (!ownExt || ownExt === compExt) {
        if (compExt === defaultPkgExt) return defaultScriptExt;
        if (compExt === defaultScriptExt) return defaultPkgExt;
      }
    }
  }

  return ownExt || defaultPkgExt;
}

/**
 * Resolves the human-readable version number for a mod, checking the mod itself,
 * its virtual flavors, any companion/staged twin, and any matching/twin entry in `modList`.
 */
export function getModVersionLabel(
  m: any,
  modList?: any[],
  companionMods?: any[]
): string {
  const isRealVersion = (v: any): v is string => {
    if (typeof v !== "string") return false;
    const trimmed = v.trim();
    if (!trimmed) return false;
    const lower = trimmed.toLowerCase();
    return (
      lower !== "local" &&
      lower !== "vlocal" &&
      lower !== "v.local" &&
      lower !== "unknown" &&
      lower !== "n/a"
    );
  };

  if (!m || typeof m === "string") return "Local";

  const hasCompanions = Array.isArray(companionMods) && companionMods.length > 0;
  const idx = getModListIndex(modList);
  if (!hasCompanions && idx && typeof m === "object") {
    const cachedVer = idx.versionByMod.get(m);
    if (cachedVer !== undefined) return cachedVer;
  }

  const directCandidates = [
    m.version,
    m.mod_version,
    m.latest_version,
    m.version_label,
  ];
  for (const c of directCandidates) {
    if (isRealVersion(c)) {
      const res = c.trim();
      if (!hasCompanions && idx && typeof m === "object") {
        idx.versionByMod.set(m, res);
      }
      return res;
    }
  }

  if (Array.isArray(m.flavors)) {
    for (const f of m.flavors) {
      const fv = f?.version || f?.mod_version || f?.latest_version;
      if (isRealVersion(fv)) {
        const res = fv.trim();
        if (!hasCompanions && idx && typeof m === "object") {
          idx.versionByMod.set(m, res);
        }
        return res;
      }
    }
  }

  const targetKey = getModBaseKey(m);
  const rawFamilyId = String(
    m.dbId || m.baseFamilyId || m.familyId || m.hash || ""
  ).replace(/^virtual_/, "");

  // Check companionMods (e.g. stagedExtras twin like UI CHEATS EXTENSION (1.54))
  if (hasCompanions) {
    for (const comp of companionMods!) {
      if (!comp || typeof comp === "string") continue;
      const compKey = getModBaseKey(comp);
      const compFamId = String(
        comp.dbId || comp.baseFamilyId || comp.familyId || comp.hash || ""
      ).replace(/^virtual_/, "");
      const isTwin =
        (targetKey && compKey && targetKey === compKey) ||
        (rawFamilyId && compFamId && rawFamilyId === compFamId);
      if (isTwin) {
        const cv =
          comp.version ||
          comp.mod_version ||
          comp.latest_version ||
          comp.version_label;
        if (isRealVersion(cv)) return cv.trim();
      }
    }
  }

  if (idx) {
    const candidateSet = new Set<any>();
    if (m.hash) {
      const byH = idx.byHash.get(String(m.hash));
      if (byH) candidateSet.add(byH);
    }
    if (m.id) {
      const byI = idx.byId.get(String(m.id));
      if (byI) candidateSet.add(byI);
    }
    if (rawFamilyId) {
      const famMatches = idx.siblingsByFamilyId.get(rawFamilyId);
      if (famMatches) famMatches.forEach((s) => candidateSet.add(s));
    }
    if (targetKey) {
      const keyMatches = idx.siblingsByBaseKey.get(targetKey);
      if (keyMatches) keyMatches.forEach((s) => candidateSet.add(s));
    }

    for (const sibling of candidateSet) {
      const sv =
        sibling.version || sibling.mod_version || sibling.latest_version;
      if (isRealVersion(sv)) {
        const res = sv.trim();
        if (!hasCompanions && typeof m === "object") {
          idx.versionByMod.set(m, res);
        }
        return res;
      }
      if (Array.isArray(sibling.flavors)) {
        for (const f of sibling.flavors) {
          const fv = f?.version || f?.mod_version || f?.latest_version;
          if (isRealVersion(fv)) {
            const res = fv.trim();
            if (!hasCompanions && typeof m === "object") {
              idx.versionByMod.set(m, res);
            }
            return res;
          }
        }
      }
    }
  }

  const fallback = m.version || m.mod_version || m.latest_version;
  if (typeof fallback === "string" && fallback.trim() && isRealVersion(fallback)) {
    const res = fallback.trim();
    if (!hasCompanions && idx && typeof m === "object") {
      idx.versionByMod.set(m, res);
    }
    return res;
  }
  if (!hasCompanions && idx && typeof m === "object") {
    idx.versionByMod.set(m, "Local");
  }
  return "Local";
}

/**
 * Resolves a report's mod (which may have been stored as a virtual family card or minimal object)
 * to its actual non-virtual physical mod entry in `modList`.
 * If the mod has twins (e.g. primary module and script companion) and one of them is in `stagedExtras`,
 * it selects the complementary twin that is NOT in `stagedExtras`.
 */
export function resolveRealReportMod(
  m: any,
  stagedExtras?: any[],
  modList?: any[]
): any {
  if (!m || typeof m === "string") return m;
  const idx = getModListIndex(modList);
  if (!idx) return m;

  const hasStagedExtras = Array.isArray(stagedExtras) && stagedExtras.length > 0;
  if (!hasStagedExtras && typeof m === "object") {
    const cachedResolved = idx.resolvedByMod.get(m);
    if (cachedResolved !== undefined) return cachedResolved;
  }

  const isVirtualMod =
    Boolean(m.isVirtual) || String(m.hash || "").startsWith("virtual_");

  if (!isVirtualMod) {
    const lowerName = String(m.name || "").toLowerCase();
    const leafName = lowerName ? lowerName.split(/[\\/]/).pop() || "" : "";
    const strippedName = lowerName.replace(/\.[a-z0-9]{2,12}$/i, "");
    const exactMatch =
      (m.hash && idx.byHash.get(String(m.hash))) ||
      (lowerName && idx.byLowerName.get(lowerName)) ||
      (leafName && idx.byLowerName.get(leafName)) ||
      (strippedName && idx.byStrippedLowerName.get(strippedName));

    if (exactMatch) {
      const resolvedVer = getModVersionLabel(exactMatch, modList, stagedExtras);
      const result = {
        ...exactMatch,
        ...m,
        name: exactMatch.name || m.name,
        physical_path: exactMatch.physical_path || m.physical_path || exactMatch.name,
        file_extension: exactMatch.file_extension || m.file_extension,
        version: resolvedVer !== "Local" ? resolvedVer : m.version,
        hash: exactMatch.hash || m.hash,
      };
      if (!hasStagedExtras && typeof m === "object") {
        idx.resolvedByMod.set(m, result);
        idx.resolvedByMod.set(result, result);
      }
      return result;
    }
    if (!hasStagedExtras && typeof m === "object") {
      idx.resolvedByMod.set(m, m);
    }
    return m;
  }

  // If m is a virtual family card, find its physical family members via O(1) index
  const rawFamilyId = String(m.dbId || m.baseFamilyId || m.hash || "").replace(
    /^virtual_/,
    ""
  );
  const targetKey = getModBaseKey(m);

  const candidateSet = new Set<any>();
  if (rawFamilyId) {
    const famCandidates = idx.nonVirtualsByFamilyId.get(rawFamilyId);
    if (famCandidates) famCandidates.forEach((c) => candidateSet.add(c));
  }
  if (targetKey) {
    const keyCandidates = idx.nonVirtualsByBaseKey.get(targetKey);
    if (keyCandidates) keyCandidates.forEach((c) => candidateSet.add(c));
  }

  let candidates = Array.from(candidateSet);

  if (
    candidates.length === 0 &&
    Array.isArray(m.flavors) &&
    m.flavors.length > 0
  ) {
    candidates = m.flavors;
  }

  if (candidates.length === 0) return m;
  if (candidates.length === 1) {
    if (!hasStagedExtras && typeof m === "object") {
      idx.resolvedByMod.set(m, candidates[0]);
    }
    return candidates[0];
  }

  if (hasStagedExtras) {
    const resolvedExtras = stagedExtras!.map((s: any) =>
      resolveRealReportMod(s, [], modList)
    );
    const stagedHashes = new Set(
      resolvedExtras.map((s: any) => s?.hash).filter(Boolean)
    );
    const stagedNames = new Set(
      resolvedExtras
        .map((s: any) => String(s?.name || "").toLowerCase())
        .filter(Boolean)
    );
    const stagedExts = new Set(
      resolvedExtras
        .map((s: any) => getModExtensionLabel(s, undefined, modList))
        .filter(Boolean)
    );

    const notInStaged = candidates.filter(
      (c: any) =>
        !(c.hash && stagedHashes.has(c.hash)) &&
        !(c.name && stagedNames.has(String(c.name).toLowerCase()))
    );
    if (notInStaged.length > 0) {
      return notInStaged[0];
    }

    const diffExt = candidates.filter(
      (c: any) => !stagedExts.has(getModExtensionLabel(c, undefined, modList))
    );
    if (diffExt.length > 0) {
      return diffExt[0];
    }
  }

  if (!hasStagedExtras && typeof m === "object") {
    idx.resolvedByMod.set(m, candidates[0]);
  }
  return candidates[0];
}

const CLEAN_MOD_ACRONYMS = new Set([
  "UI",
  "CC",
  "XML",
  "JSON",
  "INI",
  "CFG",
  "API",
  "SDK",
  "DLC",
  "HD",
  "HQ",
  "NONHQ",
  "UHD",
  "4K",
  "2K",
  "2D",
  "3D",
  "DX9",
  "DX11",
  "DX12",
  "FPS",
  "VRAM",
  "RAM",
  "CPU",
  "GPU",
  "NPC",
  "AI",
  "OS",
]);

function formatReadableModName(raw: string): string {
  const spaced = String(raw || "")
    .replace(/([\]})])([A-Za-z0-9])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!spaced) return "";

  return spaced
    .split(" ")
    .map((token) => {
      const match = token.match(/^([([{'‘’"“”]*)(.*?)([)\]}'‘’"“”:,.;!?]*)$/);
      if (!match) return token;
      const [, prefix, core, suffix] = match;
      if (!core) return token;

      const upperCore = core.toUpperCase();
      if (CLEAN_MOD_ACRONYMS.has(upperCore)) {
        return `${prefix}${upperCore}${suffix}`;
      }
      if (/[A-Za-z]/.test(core) && /\d/.test(core)) {
        return `${prefix}${upperCore}${suffix}`;
      }
      if (core.length <= 1) {
        return `${prefix}${upperCore}${suffix}`;
      }
      if (core === core.toLowerCase() || core === core.toUpperCase()) {
        return `${prefix}${core.charAt(0).toUpperCase()}${core.slice(1).toLowerCase()}${suffix}`;
      }
      return `${prefix}${core}${suffix}`;
    })
    .join(" ");
}

/**
 * Cleans a mod's base display name (stripping file extensions and redundant trailing _Scripts suffix
 * since the [ext] tag explicitly shows the file type).
 */
export function getCleanModBaseName(m: any, activeGameSchema?: any): string {
  if (!m) return "Unknown";
  const raw =
    typeof m === "string"
      ? m
      : m.displayName || m.name || "Unknown";
  const schema = activeGameSchema || useStore.getState().activeGameSchema;
  const stripped = String(raw)
    .split(/[\\/]/)
    .pop()!
    .replace(/\s*\[[a-z0-9._-]{1,16}\](?:\s*\([^)]*\))?$/i, "")
    .replace(getExtensionRegex(schema), "")
    .replace(/\.(scripts?|zip|rar|7z|tar|gz|dll|asi|so|dylib)$/i, "")
    .replace(/_/g, " ")
    .replace(/\s+scripts?$/i, "")
    .trim();

  return formatReadableModName(stripped) || stripped || "Unknown";
}

/**
 * Formats a mod with its file extension and version number:
 * Ex: `CORE ENGINE MODULE [script] (1.54)`
 */
export function formatModWithExtAndVersion(
  m: any,
  activeGameSchema?: any,
  modList?: any[],
  companionMods?: any[]
): string {
  if (!m) return "UNKNOWN";
  const resolved = resolveRealReportMod(m, companionMods, modList);
  const baseName = getCleanModBaseName(resolved, activeGameSchema);
  const ext = getModExtensionLabel(
    resolved,
    activeGameSchema,
    modList,
    companionMods
  );
  const ver = getModVersionLabel(resolved, modList, companionMods);
  return `${baseName} [${ext}] (${ver})`;
}

/**
 * Builds the complete Sanctuary OS Lab Report text (`Lab_Report_#.txt`), including:
 * - Target Mod metadata
 * - Dependencies Loaded for Test (Symbiotic) & Missing Dependencies
 * - Conflicts Loaded for Test (Adversarial)
 * - Known Error Stamp (if applicable)
 * - Scrubbed Execution Log (`[REDACTED BY SANCTUARY]`)
 */
export function buildFormattedLabReportText(opts: BuildLabReportOptions): string {
  const {
    reportNumber,
    mod,
    targetMod,
    errorFound = false,
    time,
    date,
    selectedVersion,
    gameVersion,
    logSnippet,
    rawLogText,
    conflictTarget,
    stagedExtras = [],
    conflictExtras = [],
    missingDeps = [],
    linkedFiles = [],
    matchedRules: explicitMatchedRules,
    activeGameSchema,
    modList,
  } = opts;

  const resolvedMod = resolveRealReportMod(
    mod || targetMod,
    stagedExtras,
    modList
  );
  const resolvedVersion = selectedVersion || gameVersion || "Local";
  const resolvedRawLog = logSnippet ?? rawLogText ?? "";
  const resolvedDate =
    date || (time ? new Date(time).toLocaleString() : new Date().toLocaleString());

  const scrubbedLog = extractCleanRealLogContent(resolvedRawLog);
  const matchedRules: SchemaExceptionRule[] =
    Array.isArray(explicitMatchedRules) && explicitMatchedRules.length > 0
      ? explicitMatchedRules
      : matchExceptionRules(scrubbedLog, activeGameSchema);

  const formatEntry = (item: any, companions?: any[]) =>
    formatModWithExtAndVersion(
      resolveRealReportMod(item, companions, modList),
      activeGameSchema,
      modList,
      companions
    );

  const depsList = (Array.isArray(stagedExtras) ? stagedExtras : [])
    .map((d) => formatEntry(d))
    .filter(Boolean);
  const missingList = (Array.isArray(missingDeps) ? missingDeps : [])
    .map((mItem) => formatEntry(mItem))
    .filter(Boolean);
  const conflictsList = [
    ...(conflictTarget ? [`[Primary Adversary] ${formatEntry(conflictTarget)}`] : []),
    ...(Array.isArray(conflictExtras) ? conflictExtras : []).map(
      (c) => `[Additional Adversary] ${formatEntry(c)}`
    ),
  ].filter(Boolean);

  const targetFormatted = resolvedMod
    ? formatEntry(resolvedMod, stagedExtras)
    : "Unknown";
  const targetModVersion = getModVersionLabel(resolvedMod, modList, stagedExtras);
  const targetModExt = getModExtensionLabel(
    resolvedMod,
    activeGameSchema,
    modList,
    stagedExtras
  );

  const lines: string[] = [
    "=========================================",
    `SANCTUARY OS LAB REPORT (Lab_Report_${reportNumber})`,
    "=========================================",
    `Report ID     : Lab_Report_${reportNumber}`,
    `Date          : ${resolvedDate}`,
    `Verdict       : ${errorFound ? "FAILED (Exception Detected)" : "VERIFIED (Passed)"}`,
    `Game Version  : ${resolvedVersion}`,
    `Target Mod    : ${targetFormatted}`,
    `File Type     : [${targetModExt}]`,
    `Mod Version   : ${targetModVersion}`,
    `Mod ID (Hash) : ${resolvedMod?.hash || resolvedMod?.id || "N/A"}`,
    `Privacy Guard : User Data Scrubbed (${REDACTED_TOKEN})`,
    "",
    "-----------------------------------------",
    "DEPENDENCIES & CONFLICTS LOADED FOR TEST",
    "-----------------------------------------",
    `Dependencies Loaded (${depsList.length}):`,
    ...(depsList.length > 0 ? depsList.map((d) => `  - ${d}`) : ["  - None Loaded"]),
  ];

  if (missingList.length > 0) {
    lines.push(
      `Missing Dependencies (${missingList.length}):`,
      ...missingList.map((mItem) => `  - [MISSING] ${mItem}`)
    );
  }

  lines.push(
    `Conflicts Loaded (${conflictsList.length}):`,
    ...(conflictsList.length > 0 ? conflictsList.map((c) => `  - ${c}`) : ["  - None Loaded"])
  );

  if (Array.isArray(linkedFiles) && linkedFiles.length > 0) {
    lines.push(
      `Sandbox Deployed Files (${linkedFiles.length}):`,
      ...linkedFiles.map((f) => `  - ${scrubLogUserData(f)}`)
    );
  }

  if (matchedRules.length > 0) {
    lines.push(
      "",
      "-----------------------------------------",
      "KNOWN ERROR STAMP (COMMUNITY DIAGNOSIS)",
      "-----------------------------------------"
    );
    matchedRules.forEach((rule, idx) => {
      const rawNormSev = normalizeRuleSeverity(rule);
      const normSev =
        rawNormSev === "unrelated" && errorFound ? "unstable" : rawNormSev;
      const sevLabel =
        normSev === "corrupted"
          ? "CORRUPTED (FATAL MOD ERROR)"
          : normSev === "unrelated"
            ? "UNRELATED (NORMAL BASE GAME BUG)"
            : "UNSTABLE (UI / AUTONOMY EXCEPTION)";
      if (idx > 0) lines.push("---");
      lines.push(
        `[KNOWN ERROR STAMP]: ${rule.title}`,
        `Classification   : ${sevLabel}`,
        `Matched Pattern  : ${rule.pattern}`,
        ...(rule.file_hint ? [`Log File Hint    : ${rule.file_hint}`] : []),
        `Diagnosis        : ${rule.diagnosis}`,
        `Recommended Fix  : ${rule.resolution}`
      );
    });
  }

  lines.push(
    "=========================================",
    "",
    "--- EXECUTION LOG (SCRUBBED BY SANCTUARY) ---",
    formatHumanReadableLogText(scrubbedLog) || "No execution log recorded."
  );

  return lines.join("\n");
}

export interface ExtractReportLoadoutOptions {
  targetMod?: any;
  testerNote?: string | null;
  logText?: string | null;
  explicitDependencies?: any[];
  explicitConflictTarget?: any;
  explicitConflictExtras?: any[];
  linkedFiles?: string[];
  modList?: any[];
  allMods?: any[];
  activeGameSchema?: any;
}

export interface ExtractedReportLoadout {
  dependencies: any[];
  conflictTarget: any | null;
  conflictExtras: any[];
}

/**
 * Automatically pulls & resolves a report's Dependencies and Conflicts from multiple sources:
 * 1. Explicit report props (`explicitDependencies`, `explicitConflictTarget`, `explicitConflictExtras`)
 * 2. `testerNote` JSON (`{ dependencies, conflictTarget, conflictExtras }`)
 * 3. `logText` (`SANCTUARY OS LAB REPORT` header lines: `Dependencies Loaded`, `Conflicts Loaded`, `Sandbox Deployed Files`)
 * 4. `localStorage.getItem("sanctuary_test_history_<workspace>")` matching `targetMod`
 * 5. Automatic twin/companion lookup in `modList` and `allMods` (e.g. pairing a script module with its primary binary twin)
 */
export function extractReportLoadoutFromLogAndContext(
  opts: ExtractReportLoadoutOptions
): ExtractedReportLoadout {
  const {
    targetMod,
    testerNote,
    logText,
    explicitDependencies = [],
    explicitConflictTarget = null,
    explicitConflictExtras = [],
    linkedFiles = [],
    modList = [],
    allMods = [],
    activeGameSchema,
  } = opts;

  const idx = getModListIndex(modList);
  const nonVirtuals = idx ? idx.nonVirtuals : modList.filter((m: any) => !m?.isVirtual);
  const targetBaseKey = getModBaseKey(targetMod);
  const targetOwnExt = targetMod
    ? getModExtensionLabel(targetMod, activeGameSchema, modList)
    : "";

  const resolveEntry = (rawItem: any, preferredExtHint?: string): any | null => {
    if (!rawItem) return null;
    if (typeof rawItem === "object") {
      const resolved = resolveRealReportMod(rawItem, undefined, modList);
      return {
        ...resolved,
        id:
          resolved.id ||
          resolved.dbId ||
          resolved.hash ||
          `${getModBaseKey(resolved)}_${getModExtensionLabel(resolved, activeGameSchema, modList)}`,
      };
    }

    let rawStr = String(rawItem).trim();
    if (!rawStr || /^none loaded$/i.test(rawStr)) return null;

    rawStr = rawStr
      .replace(/^-\s*/, "")
      .replace(/^\[(?:Primary|Additional)\s+Adversary\]\s*/i, "")
      .replace(/^\[MISSING\]\s*/i, "")
      .trim();
    if (!rawStr || /^none loaded$/i.test(rawStr)) return null;

    // Parse formatted report line like: UI CHEATS EXTENSION [package] (1.54)
    let parsedExt = preferredExtHint || "";
    let parsedVer = "";
    const formattedMatch = rawStr.match(
      /^(.*?)\s*\[([a-z0-9_.-]+)\]\s*(?:\(([^)]+)\))?$/i
    );
    let cleanRawName = rawStr;
    if (formattedMatch) {
      cleanRawName = formattedMatch[1].trim();
      parsedExt = formattedMatch[2].trim().toLowerCase();
      if (formattedMatch[3]) parsedVer = formattedMatch[3].trim();
    } else {
      const extSuffixMatch = rawStr.match(/\.([a-z0-9]{2,12})$/i);
      if (extSuffixMatch) {
        parsedExt = extSuffixMatch[1].toLowerCase();
      } else if (/script/i.test(rawStr)) {
        const primaryScriptExt = Array.isArray(activeGameSchema?.extensions?.scripts) && activeGameSchema.extensions.scripts[0]
          ? String(activeGameSchema.extensions.scripts[0]).replace(/^\./, "").toLowerCase()
          : "script";
        parsedExt = primaryScriptExt;
      }
    }

    const itemBaseKey = normalizeBaseKey(cleanRawName);
    const lowerClean = cleanRawName.toLowerCase();

    // 1. Search physical modList first
    const localCandidates = nonVirtuals.filter((m: any) => {
      if (!m) return false;
      const mLower = String(m.name || "").toLowerCase();
      const mDispLower = String(m.displayName || "").toLowerCase();
      if (mLower === lowerClean || mDispLower === lowerClean) return true;
      const mKey = getModBaseKey(m);
      return Boolean(itemBaseKey && mKey && mKey === itemBaseKey);
    });

    if (localCandidates.length > 0) {
      const extMatched = parsedExt
        ? localCandidates.find(
            (m: any) =>
              getModExtensionLabel(m, activeGameSchema, modList).toLowerCase() ===
              parsedExt
          )
        : null;
      const chosen = extMatched || localCandidates[0];
      return {
        ...chosen,
        id: chosen.id || chosen.dbId || chosen.hash || chosen.name,
        file_extension:
          chosen.file_extension ||
          parsedExt ||
          getModExtensionLabel(chosen, activeGameSchema, modList),
        version:
          getModVersionLabel(chosen, modList) !== "Local"
            ? getModVersionLabel(chosen, modList)
            : parsedVer || chosen.version || "Local",
      };
    }

    // 2. Search cloud allMods
    const cloudCandidates = (allMods || []).filter((m: any) => {
      if (!m) return false;
      const mLower = String(m.name || "").toLowerCase();
      if (mLower === lowerClean) return true;
      const mKey = getModBaseKey(m);
      return Boolean(itemBaseKey && mKey && mKey === itemBaseKey);
    });

    if (cloudCandidates.length > 0) {
      const extMatched = parsedExt
        ? cloudCandidates.find(
            (m: any) =>
              getModExtensionLabel(m, activeGameSchema, modList).toLowerCase() ===
              parsedExt
          )
        : null;
      const chosen = extMatched || cloudCandidates[0];
      return {
        ...chosen,
        id: chosen.id || chosen.hash || chosen.name,
        file_extension:
          chosen.file_extension ||
          parsedExt ||
          getModExtensionLabel(chosen, activeGameSchema, modList),
        version:
          getModVersionLabel(chosen, modList) !== "Local"
            ? getModVersionLabel(chosen, modList)
            : parsedVer || chosen.latest_version || "Local",
      };
    }

    // 3. Construct fallback object so item is never dropped
    return {
      id: `${itemBaseKey || cleanRawName}_${parsedExt || "mod"}`,
      hash: `${itemBaseKey || cleanRawName}_${parsedExt || "mod"}`,
      name: cleanRawName,
      displayName: getCleanModBaseName(cleanRawName),
      file_extension: parsedExt || "",
      version: parsedVer || "Local",
    };
  };

  const depsAcc: any[] = [];
  let resolvedConflictTarget: any | null = null;
  const conflictExtrasAcc: any[] = [];

  const isSameAsTarget = (candidate: any): boolean => {
    if (!targetMod || !candidate) return false;
    if (
      targetMod.id &&
      candidate.id &&
      String(targetMod.id) === String(candidate.id)
    ) {
      return true;
    }
    if (
      targetMod.hash &&
      candidate.hash &&
      String(targetMod.hash) === String(candidate.hash)
    ) {
      return true;
    }
    const candKey = getModBaseKey(candidate);
    const candExt = getModExtensionLabel(candidate, activeGameSchema, modList);
    if (targetBaseKey && candKey && targetBaseKey === candKey) {
      // If it shares the base key AND has the same file extension, it's the target mod itself.
      // If it has a different extension (e.g. binary twin of a script target), it IS a companion dependency!
      return Boolean(targetOwnExt && candExt && targetOwnExt === candExt);
    }
    return false;
  };

  const pushUniqueDep = (raw: any, extHint?: string) => {
    const resolved = resolveEntry(raw, extHint);
    if (!resolved || isSameAsTarget(resolved)) return;
    const key = `${getModBaseKey(resolved)}_${getModExtensionLabel(
      resolved,
      activeGameSchema,
      modList
    )}`;
    if (
      !depsAcc.some(
        (d) =>
          `${getModBaseKey(d)}_${getModExtensionLabel(
            d,
            activeGameSchema,
            modList
          )}` === key
      )
    ) {
      depsAcc.push(resolved);
    }
  };

  const pushUniqueConflictExtra = (raw: any) => {
    const resolved = resolveEntry(raw);
    if (!resolved || isSameAsTarget(resolved)) return;
    const key = `${getModBaseKey(resolved)}_${getModExtensionLabel(
      resolved,
      activeGameSchema,
      modList
    )}`;
    if (
      resolvedConflictTarget &&
      `${getModBaseKey(resolvedConflictTarget)}_${getModExtensionLabel(
        resolvedConflictTarget,
        activeGameSchema,
        modList
      )}` === key
    ) {
      return;
    }
    if (
      !conflictExtrasAcc.some(
        (c) =>
          `${getModBaseKey(c)}_${getModExtensionLabel(
            c,
            activeGameSchema,
            modList
          )}` === key
      )
    ) {
      conflictExtrasAcc.push(resolved);
    }
  };

  // 1. Explicit props
  if (Array.isArray(explicitDependencies)) {
    explicitDependencies.forEach((d) => pushUniqueDep(d));
  }
  if (explicitConflictTarget) {
    resolvedConflictTarget = resolveEntry(explicitConflictTarget);
  }
  if (Array.isArray(explicitConflictExtras)) {
    explicitConflictExtras.forEach((c) => pushUniqueConflictExtra(c));
  }

  // 2. Parse testerNote JSON
  if (testerNote && typeof testerNote === "string") {
    try {
      const parsed = JSON.parse(testerNote);
      if (parsed && typeof parsed === "object") {
        if (!resolvedConflictTarget && parsed.conflictTarget) {
          resolvedConflictTarget = resolveEntry(parsed.conflictTarget);
        }
        if (Array.isArray(parsed.dependencies)) {
          parsed.dependencies.forEach((d: any) => pushUniqueDep(d));
        }
        if (Array.isArray(parsed.conflictExtras)) {
          parsed.conflictExtras.forEach((c: any) => pushUniqueConflictExtra(c));
        }
      }
    } catch {}
  }

  // 3. Parse directly from SANCTUARY OS LAB REPORT text (logText)
  if (logText && typeof logText === "string") {
    const depBlockMatch = logText.match(
      /Dependencies Loaded \(\d+\):\r?\n((?:  - .*\r?\n?)+)/i
    );
    if (depBlockMatch && depBlockMatch[1]) {
      depBlockMatch[1]
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith("- ") && !/none loaded/i.test(l))
        .forEach((l) => pushUniqueDep(l));
    }

    const conflictBlockMatch = logText.match(
      /Conflicts Loaded \(\d+\):\r?\n((?:  - .*\r?\n?)+)/i
    );
    if (conflictBlockMatch && conflictBlockMatch[1]) {
      conflictBlockMatch[1]
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith("- ") && !/none loaded/i.test(l))
        .forEach((l) => {
          if (/\[Primary Adversary\]/i.test(l) || !resolvedConflictTarget) {
            const resolved = resolveEntry(l);
            if (resolved && !isSameAsTarget(resolved)) {
              if (!resolvedConflictTarget) {
                resolvedConflictTarget = resolved;
              } else {
                pushUniqueConflictExtra(resolved);
              }
            }
          } else {
            pushUniqueConflictExtra(l);
          }
        });
    }

    const deployedBlockMatch = logText.match(
      /Sandbox Deployed Files \(\d+\):\r?\n((?:  - .*\r?\n?)+)/i
    );
    if (deployedBlockMatch && deployedBlockMatch[1]) {
      deployedBlockMatch[1]
        .split(/\r?\n/)
        .map((l) => l.trim().replace(/^-\s*/, ""))
        .filter(Boolean)
        .forEach((fileLine) => pushUniqueDep(fileLine));
    }
  }

  // 3b. Linked files array
  if (Array.isArray(linkedFiles) && linkedFiles.length > 0) {
    linkedFiles.forEach((f) => pushUniqueDep(f));
  }

  // 4. Check workspace-scoped localStorage sanctuary_test_history for matching mod
  if ((depsAcc.length === 0 || !resolvedConflictTarget) && targetBaseKey) {
    try {
      const schemaRaw =
        activeGameSchema?.id || activeGameSchema?.game_id || "default_schema";
      const cleanScope = String(schemaRaw || "").trim().toLowerCase() || "default_schema";
      const scopedHistKey = `sanctuary_test_history_${cleanScope}`;
      const rawHist = JSON.parse(localStorage.getItem(scopedHistKey) || "[]");
      if (Array.isArray(rawHist)) {
        const matchingHist = rawHist.find((entry: any) => {
          if (!entry?.mod) return false;
          if (
            targetMod?.id &&
            entry.mod.id &&
            String(targetMod.id) === String(entry.mod.id)
          ) {
            return true;
          }
          if (
            targetMod?.hash &&
            entry.mod.hash &&
            String(targetMod.hash) === String(entry.mod.hash)
          ) {
            return true;
          }
          return getModBaseKey(entry.mod) === targetBaseKey;
        });
        if (matchingHist) {
          if (
            depsAcc.length === 0 &&
            Array.isArray(matchingHist.stagedExtras) &&
            matchingHist.stagedExtras.length > 0
          ) {
            matchingHist.stagedExtras.forEach((d: any) => pushUniqueDep(d));
          }
          if (!resolvedConflictTarget && matchingHist.conflictTarget) {
            resolvedConflictTarget = resolveEntry(matchingHist.conflictTarget);
          }
          if (
            conflictExtrasAcc.length === 0 &&
            Array.isArray(matchingHist.conflictExtras) &&
            matchingHist.conflictExtras.length > 0
          ) {
            matchingHist.conflictExtras.forEach((c: any) =>
              pushUniqueConflictExtra(c)
            );
          }
        }
      }
    } catch {}
  }

  // 5. Automatic Twin / Companion lookup in modList and allMods when no explicit dependencies were attached
  if (targetMod && targetBaseKey) {
    // Check explicit targetMod.dependencies if present
    if (targetMod.dependencies) {
      const rawDeps = Array.isArray(targetMod.dependencies)
        ? targetMod.dependencies
        : String(targetMod.dependencies)
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
      rawDeps.forEach((d: any) => pushUniqueDep(d));
    }

    // Check local modList for complementary twin (e.g. binary companion for script module or vice versa)
    if (idx) {
      const localTwins = idx.nonVirtualsByBaseKey.get(targetBaseKey) || [];
      localTwins.forEach((twin: any) => {
        const twinExt = getModExtensionLabel(twin, activeGameSchema, modList);
        if (twinExt && targetOwnExt && twinExt !== targetOwnExt) {
          pushUniqueDep(twin, twinExt);
        }
      });
    }

    // Check cloud allMods for complementary twin (e.g. primary module vs script companion)
    if (Array.isArray(allMods) && allMods.length > 0) {
      allMods.forEach((m: any) => {
        if (!m || getModBaseKey(m) !== targetBaseKey) return;
        const mExt = getModExtensionLabel(m, activeGameSchema, modList);
        if (mExt && targetOwnExt && mExt !== targetOwnExt) {
          pushUniqueDep(m, mExt);
        }
      });
    }
  }

  return {
    dependencies: depsAcc,
    conflictTarget: resolvedConflictTarget,
    conflictExtras: conflictExtrasAcc,
  };
}



