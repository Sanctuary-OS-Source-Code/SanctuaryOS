/// <reference path="./vite.node.d.ts" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

import fs from 'fs';
import path from 'path';

const host = process.env.TAURI_DEV_HOST;

const DIRECTIVE_FILE_MAP: Record<string, string> = {
  citizen_guide: "Citizen Guide.md",
  phase_roadmap: "Phase Roadmap.md",
  forking_guide: "Sanctuary OS Forking & Architecture Guide.md",
  master_architecture: "Master Architecture & Feature Document.md",
  master_protocols: "Master Protocol List.md",
  compliance_protocol: "Compliance Protocol.md",
  partners_agreement: "Partners Agreement.md",
  eula: "EULA.md",
  privacy: "Privacy Policy.md",
  terms: "Terms of Service.md",
  release_notes_public: "Release Notes (Community Blog).md",
  release_notes_dev: "Release Notes (Dev).md",
  changelog_running: "changelog (running).md",
  changelog_dev: "changelog.md",
};

function generateSanctuaryDevToken(): string {
  const bytes = new Uint8Array(32);
  const webCrypto = (globalThis as any).crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const SANCTUARY_DEV_TOKEN = generateSanctuaryDevToken();

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  if (!provided || !expected || provided.length !== expected.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function isLoopbackRemoteAddress(addr: string): boolean {
  const normalized = String(addr || "").trim().toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "::ffff:127.0.0.1"
  );
}

function isAllowedDevHost(hostHeader: string): boolean {
  const raw = String(hostHeader || "").trim().toLowerCase();
  if (!raw) return false;
  const withoutPort = raw.startsWith("[")
    ? raw.replace(/\]:\d+$/, "]")
    : raw.replace(/:\d+$/, "");
  return (
    withoutPort === "localhost" ||
    withoutPort === "127.0.0.1" ||
    withoutPort === "[::1]"
  );
}

function isAllowedDevOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return true;
  const raw = String(originHeader).trim().toLowerCase();
  if (raw === "tauri://localhost") return true;
  const match = raw.match(/^https?:\/\/(\[[0-9a-f:]+\]|[^/:]+)(?::\d+)?$/i);
  if (!match) return false;
  const hostname = match[1].toLowerCase();
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "tauri.localhost"
  );
}

function extractQueryToken(urlStr: string | undefined): string {
  if (!urlStr) return "";
  const qIdx = urlStr.indexOf("?");
  if (qIdx === -1) return "";
  const query = urlStr.slice(qIdx + 1);
  for (const part of query.split("&")) {
    const [k, v] = part.split("=");
    if (k === "token" && v) {
      try {
        return decodeURIComponent(v);
      } catch {
        return v;
      }
    }
  }
  return "";
}

function verifyDevMiddlewareRequest(
  req: any,
  res: any,
  allowQueryToken = false
): boolean {
  const remoteAddr =
    req?.socket?.remoteAddress || req?.connection?.remoteAddress || "";
  const hostHeader = req?.headers?.host || "";
  const originHeader = req?.headers?.origin;
  const headerToken =
    typeof req?.headers?.["x-sanctuary-dev-token"] === "string"
      ? req.headers["x-sanctuary-dev-token"]
      : "";
  const providedToken =
    headerToken || (allowQueryToken ? extractQueryToken(req?.url) : "");

  if (
    !isLoopbackRemoteAddress(remoteAddr) ||
    !isAllowedDevHost(hostHeader) ||
    !isAllowedDevOrigin(originHeader) ||
    !constantTimeTokenMatch(providedToken, SANCTUARY_DEV_TOKEN)
  ) {
    res.statusCode = 403;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Forbidden" }));
    return false;
  }
  return true;
}

function devLexiconSyncPlugin() {
  let cachedDevSession: {
    access_token: string;
    refresh_token: string;
    user_id?: string;
    updated_at: number;
  } | null = null;
  const desktopWebAuthnClients = new Set<any>();
  const pendingWebAuthnRequests = new Map<string, { res: any; timer: any }>();

  return {
    name: 'dev-lexicon-sync',
    configureServer(server: any) {
      server.middlewares.use('/__dev-session', (req: any, res: any) => {
        if (!verifyDevMiddlewareRequest(req, res)) return;
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'GET') {
          res.statusCode = 200;
          res.end(JSON.stringify({ session: cachedDevSession }));
          return;
        }
        if (req.method === 'DELETE') {
          cachedDevSession = null;
          res.statusCode = 200;
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk: any) => { body += chunk; });
          req.on('end', () => {
            try {
              const data = JSON.parse(body || '{}');
              if (data.access_token && data.refresh_token) {
                cachedDevSession = {
                  access_token: String(data.access_token),
                  refresh_token: String(data.refresh_token),
                  user_id: data.user_id ? String(data.user_id) : undefined,
                  updated_at: Date.now(),
                };
              }
              res.statusCode = 200;
              res.end(JSON.stringify({ ok: true }));
            } catch (e: any) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: e?.message || 'Invalid JSON' }));
            }
          });
          return;
        }
        res.statusCode = 405;
        res.end(JSON.stringify({ error: 'Method not allowed' }));
      });

      server.middlewares.use('/__dev-webauthn/stream', (req: any, res: any) => {
        if (!verifyDevMiddlewareRequest(req, res, true)) return;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        });
        res.write(': connected\n\n');
        desktopWebAuthnClients.add(res);
        req.on('close', () => {
          desktopWebAuthnClients.delete(res);
        });
      });

      server.middlewares.use('/__dev-webauthn/request', (req: any, res: any) => {
        if (!verifyDevMiddlewareRequest(req, res)) return;
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.on('data', (chunk: any) => { body += chunk; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          if (desktopWebAuthnClients.size === 0) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'no_desktop_bridge' }));
            return;
          }
          try {
            const { kind, options } = JSON.parse(body || '{}');
            const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            const timer = setTimeout(() => {
              pendingWebAuthnRequests.delete(requestId);
              if (!res.writableEnded) {
                res.statusCode = 504;
                res.end(JSON.stringify({ error: 'Desktop WebAuthn bridge timed out.' }));
              }
            }, 65000);
            pendingWebAuthnRequests.set(requestId, { res, timer });

            const payload = JSON.stringify({ requestId, kind, options });
            const targetClient = Array.from(desktopWebAuthnClients)[0];
            if (targetClient) {
              targetClient.write(`data: ${payload}\n\n`);
            }
          } catch (e: any) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: e?.message || 'Invalid WebAuthn bridge payload' }));
          }
        });
      });

      server.middlewares.use('/__dev-webauthn/response', (req: any, res: any) => {
        if (!verifyDevMiddlewareRequest(req, res)) return;
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.on('data', (chunk: any) => { body += chunk; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { requestId, credential, error } = JSON.parse(body || '{}');
            const pending = pendingWebAuthnRequests.get(requestId);
            if (pending) {
              clearTimeout(pending.timer);
              pendingWebAuthnRequests.delete(requestId);
              if (!pending.res.writableEnded) {
                pending.res.statusCode = error ? 400 : 200;
                pending.res.end(JSON.stringify({ credential, error }));
              }
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true }));
          } catch (e: any) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: e?.message || 'Invalid response payload' }));
          }
        });
      });

      const writeJsonIfChanged = (filePath: string, dataObj: any): boolean => {
        const serialized = JSON.stringify(dataObj, null, 2) + '\n';
        if (fs.existsSync(filePath)) {
          const existing = fs.readFileSync(filePath, 'utf-8');
          if (existing.trim() === serialized.trim()) {
            return false;
          }
        } else {
          fs.mkdirSync(path.dirname(filePath), { recursive: true });
        }
        const tempPath = `${filePath}.${process.pid}.tmp`;
        fs.writeFileSync(tempPath, serialized, 'utf-8');
        fs.renameSync(tempPath, filePath);
        return true;
      };

      const TOKEN_TO_TERM_KEY: Record<string, string> = {
        mod: 'term_mod',
        mods: 'term_mods',
        vault: 'term_vault',
        blueprint: 'term_blueprint',
        blueprints: 'term_blueprints',
        nexus: 'term_nexus',
        citizen: 'term_citizen',
        citizens: 'term_citizens',
        mason: 'term_mason',
        masons: 'term_masons',
        dispatch: 'term_dispatch',
        dispatches: 'term_dispatches',
        lab: 'term_lab',
        backups: 'term_backups',
        settings: 'term_settings',
        chameleon: 'term_chameleon',
        chameleons: 'term_chameleons',
        lexicon: 'term_lexicon',
        lexicons: 'term_lexicons',
        delete: 'term_delete',
        remove: 'term_remove',
      };

      const interpolateSimpleForDelta = (str: string, termMap: Record<string, any>): string => {
        if (typeof str !== 'string' || !str.includes('{')) return str;
        return str.replace(/\{([A-Za-z_]+)\}/g, (full, rawName) => {
          const termKey = TOKEN_TO_TERM_KEY[String(rawName).toLowerCase()];
          if (!termKey) return full;
          const resolved = termMap[termKey];
          if (typeof resolved !== 'string' || !resolved) return full;
          if (rawName === rawName.toUpperCase()) return resolved.toUpperCase();
          if (rawName === rawName.toLowerCase()) return resolved.toLowerCase();
          return resolved;
        });
      };

      const normalizeCoreLexiconForDisk = (
        rawId: string,
        dict: Record<string, any>
      ): Record<string, any> => {
        const rawCopy: Record<string, any> = { ...dict };
        if (rawId === 'en-default' || rawId === 'en-sanctuary') {
          rawCopy._meta_lang = 'en';
        }

        let next: Record<string, any> = rawCopy;
        if (rawId === 'en-default') {
          try {
            const defPath = path.resolve(__dirname, 'src/lexicons/en-default.json');
            if (fs.existsSync(defPath)) {
              const localDef = JSON.parse(fs.readFileSync(defPath, 'utf-8'));
              next = { ...rawCopy, ...localDef, ...rawCopy };
              for (const [lk, lv] of Object.entries(localDef)) {
                if (!(lk in next) && typeof lv === 'string' && lv.trim() !== '') {
                  next[lk] = lv;
                }
              }
            }
          } catch {}
        } else if (rawId === 'en-sanctuary') {
          let defDict: Record<string, any> = {};
          try {
            const defPath = path.resolve(__dirname, 'src/lexicons/en-default.json');
            if (fs.existsSync(defPath)) {
              defDict = JSON.parse(fs.readFileSync(defPath, 'utf-8'));
            }
          } catch {}

          const mergedCandidates: Record<string, any> = {
            ...rawCopy,
            show_more: 'Expand Buffer',
          };
          const filtered: Record<string, any> = {
            _meta_author: rawCopy._meta_author || 'Sanctuary Foundry',
            _meta_badge: rawCopy._meta_badge || 'Sanctuary',
            _meta_lang: 'en',
            _meta_name: 'English: Sanctuary',
          };
          if (rawCopy._meta_version) {
            filtered._meta_version = rawCopy._meta_version;
          }
          for (const [k, v] of Object.entries(mergedCandidates)) {
            if (k.startsWith('_meta')) continue;
            if (k.startsWith('term_') && Object.prototype.hasOwnProperty.call(TOKEN_TO_TERM_KEY, k.slice(5))) {
              filtered[k] = v;
              continue;
            }
            if (typeof v !== 'string' || v.trim() === '') continue;
            if (k.startsWith('icon_')) {
              const rawGlyph = k.slice(5);
              if (v !== rawGlyph) filtered[k] = v;
              continue;
            }
            const isDynamicDomain =
              k.startsWith('class_dd_') || k.startsWith('vault_sub_') || k.startsWith('dlc_type_');
            const defVal = defDict[k];
            if (defVal === undefined && !isDynamicDomain) continue;
            if (v === defVal) continue;
            if (
              defVal !== undefined &&
              interpolateSimpleForDelta(v, rawCopy) === interpolateSimpleForDelta(defVal, rawCopy)
            ) {
              continue;
            }
            filtered[k] = v;
          }
          next = filtered;
        }

        const metaKeys: string[] = [];
        const termKeys: string[] = [];
        const restKeys: string[] = [];
        for (const k of Object.keys(next)) {
          if (k.startsWith('_meta')) metaKeys.push(k);
          else if (k.startsWith('term_')) termKeys.push(k);
          else restKeys.push(k);
        }
        metaKeys.sort((a, b) => a.localeCompare(b));
        termKeys.sort((a, b) => a.localeCompare(b));
        restKeys.sort((a, b) => a.localeCompare(b));
        const sorted: Record<string, any> = {};
        for (const k of [...metaKeys, ...termKeys, ...restKeys]) {
          sorted[k] = next[k];
        }
        return sorted;
      };

      server.middlewares.use('/__update-lexicon', (req: any, res: any) => {
        if (!verifyDevMiddlewareRequest(req, res)) return;
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk: any) => { body += chunk; });
          req.on('end', () => {
            try {
              const data = JSON.parse(body);
              const rawId = String(data.id || data.file || '').trim().replace(/\.json$/i, '');
              const { content } = data;
              // Core Hub ONLY: Spoke lexicons do not auto-sync to local source files
              if ((rawId === 'en-default' || rawId === 'en-sanctuary') && content && typeof content === 'object') {
                const lexiconsRoot = path.resolve(__dirname, 'src/lexicons');
                const filePath = path.resolve(lexiconsRoot, `${rawId}.json`);
                if (!filePath.startsWith(lexiconsRoot + path.sep)) {
                  res.statusCode = 403;
                  res.end('Forbidden');
                  return;
                }
                writeJsonIfChanged(filePath, normalizeCoreLexiconForDisk(rawId, content));
              }
              res.statusCode = 200;
              res.end('OK');
            } catch {
              res.statusCode = 500;
              res.end('Error');
            }
          });
          return;
        }
        res.statusCode = 405;
        res.end('Method not allowed');
      });

      server.middlewares.use('/__sync-core-assets', (req: any, res: any) => {
        if (!verifyDevMiddlewareRequest(req, res)) return;
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk: any) => { body += chunk; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const payload = JSON.parse(body || '{}');
            const kind = String(payload.kind || '').trim();
            const rawId = String(payload.id || '').trim().replace(/\.json$/i, '');
            const content = payload.content;

            if (!content || typeof content !== 'object') {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Invalid content object' }));
              return;
            }

            let updated = false;

            if (kind === 'core_lexicon') {
              if (rawId !== 'en-default' && rawId !== 'en-sanctuary') {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Only Core Hub lexicons (en-default, en-sanctuary) cross-sync' }));
                return;
              }
              const lexiconsRoot = path.resolve(__dirname, 'src/lexicons');
              const targetPath = path.resolve(lexiconsRoot, `${rawId}.json`);
              if (!targetPath.startsWith(lexiconsRoot + path.sep)) {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: 'Forbidden' }));
                return;
              }
              updated = writeJsonIfChanged(targetPath, normalizeCoreLexiconForDisk(rawId, content));
            } else if (kind === 'core_themes') {
              const targetPath = path.resolve(__dirname, 'src/data/core_themes.json');
              updated = writeJsonIfChanged(targetPath, content);
            } else if (kind === 'default_schema') {
              const cleanDefault = {
                ...content,
                id: 'default',
                game_id: content.game_id && String(content.game_id).trim() ? content.game_id : 'default',
              };
              delete (cleanDefault as any).dlc_catalog;
              delete (cleanDefault as any).exception_rules;
              delete (cleanDefault as any).mod_categories;
              delete (cleanDefault as any).taxonomy;
              const dataSchemaPath = path.resolve(__dirname, 'src/data/schemas/default.json');
              const rootSchemaPath = path.resolve(__dirname, 'schema.json');
              const u1 = writeJsonIfChanged(dataSchemaPath, cleanDefault);
              const u2 = writeJsonIfChanged(rootSchemaPath, cleanDefault);
              updated = u1 || u2;
            } else if (kind === 'spoke_schema_snapshot') {
              const safeId = rawId.toLowerCase();
              if (!safeId || safeId === 'default' || !/^[a-z0-9_-]+$/.test(safeId)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Invalid Spoke schema ID' }));
                return;
              }
              const schemasRoot = path.resolve(__dirname, 'src/data/schemas');
              const targetPath = path.resolve(schemasRoot, `${safeId}.json`);
              if (!targetPath.startsWith(schemasRoot + path.sep)) {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: 'Forbidden' }));
                return;
              }
              const cleanSpokeSchema = {
                ...content,
                id: content.id || safeId,
                game_id:
                  content.game_id && String(content.game_id).trim()
                    ? content.game_id
                    : content.id || safeId,
              };
              delete (cleanSpokeSchema as any).dlc_catalog;
              delete (cleanSpokeSchema as any).mod_categories;
              delete (cleanSpokeSchema as any).taxonomy;
              updated = writeJsonIfChanged(targetPath, cleanSpokeSchema);
            } else {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Unsupported asset sync kind' }));
              return;
            }

            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, updated }));
          } catch (e: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: e?.message || 'Failed to sync asset' }));
          }
        });
      });

      server.middlewares.use('/__sync-directives', (req: any, res: any) => {
        if (!verifyDevMiddlewareRequest(req, res)) return;
        if (req.method === 'GET') {
          try {
            const snapshots: any[] = [];
            for (const [slug, fileName] of Object.entries(DIRECTIVE_FILE_MAP)) {
              const filePath = path.resolve(__dirname, '..', fileName);
              if (fs.existsSync(filePath)) {
                const stat = fs.statSync(filePath);
                const content = fs.readFileSync(filePath, 'utf-8');
                snapshots.push({
                  slug,
                  file_path: fileName,
                  content,
                  modified_epoch_ms: Math.floor(stat.mtimeMs),
                });
              }
            }
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 200;
            res.end(JSON.stringify(snapshots));
          } catch (e: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: e?.message || 'Failed to read directives' }));
          }
        } else if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk: any) => { body += chunk; });
          req.on('end', () => {
            try {
              const { slug, content } = JSON.parse(body);
              const fileName = DIRECTIVE_FILE_MAP[slug];
              if (!fileName || typeof content !== 'string') {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Invalid directive slug or content' }));
                return;
              }
              const filePath = path.resolve(__dirname, '..', fileName);
              fs.writeFileSync(filePath, content, 'utf-8');
              const stat = fs.statSync(filePath);
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 200;
              res.end(JSON.stringify({ modified_epoch_ms: Math.floor(stat.mtimeMs) }));
            } catch (e: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ error: e?.message || 'Failed to write directive' }));
            }
          });
        } else {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });
    }
  };
}


function rawWorkspaceTextPlugin() {
  const virtualPrefix = "\0sanctuary-raw:";
  const workspaceParentRoot = path.resolve(__dirname, "..");
  const allowedOutsideFiles = new Set<string>([
    ...Object.values(DIRECTIVE_FILE_MAP).map((fileName) =>
      path.normalize(path.resolve(workspaceParentRoot, fileName))
    ),
    path.normalize(path.resolve(workspaceParentRoot, "schema.sql")),
    path.normalize(path.resolve(workspaceParentRoot, "schema_os.sql")),
  ]);

  return {
    name: "sanctuary-raw-workspace-text",
    enforce: "pre" as const,
    resolveId(source: string, importer?: string) {
      if (!importer || !/[?&]raw(?:&|$)/.test(source)) return null;
      const qIdx = source.indexOf("?");
      const bareSource = qIdx >= 0 ? source.slice(0, qIdx) : source;
      if (!/\.(?:md|sql)$/i.test(bareSource)) return null;
      if (!bareSource.startsWith(".")) return null;

      const cleanImporter = importer.startsWith("\0")
        ? importer.slice(1)
        : importer.split("?")[0];
      const candidate = path.normalize(
        path.resolve(path.dirname(cleanImporter), bareSource)
      );
      if (
        allowedOutsideFiles.has(candidate) ||
        candidate.startsWith(path.normalize(__dirname) + path.sep)
      ) {
        if (fs.existsSync(candidate)) {
          return `${virtualPrefix}${candidate}`;
        }
      }
      return null;
    },
    load(id: string) {
      if (!id.startsWith(virtualPrefix)) return null;
      const targetPath = id.slice(virtualPrefix.length);
      // Do NOT call `this.addWatchFile(targetPath)` in dev: Keepers Core writes these
      // workspace `.md` files on Publish / Push MD to Live, and watching `?raw` imports
      // triggers a Vite full-page reload that kicks Keepers back to the Home screen.
      const rawContent = fs.readFileSync(targetPath, "utf-8");
      return `export default ${JSON.stringify(rawContent)};`;
    },
    handleHotUpdate({ file }: { file: string }) {
      if (allowedOutsideFiles.has(path.normalize(file))) {
        return [];
      }
      return undefined;
    },
    configureServer(server: any) {
      server.middlewares.use((req: any, res: any, next: any) => {
        const rawUrl = typeof req?.url === "string" ? req.url : "";
        if (
          rawUrl.startsWith("/@fs/") &&
          /[?&]raw(?:&|$)/.test(rawUrl)
        ) {
          const qIdx = rawUrl.indexOf("?");
          const encodedFsPath = rawUrl.slice("/@fs/".length, qIdx >= 0 ? qIdx : undefined);
          let decodedFsPath = encodedFsPath;
          try {
            decodedFsPath = decodeURIComponent(encodedFsPath);
          } catch {
            // keep raw
          }
          // Strip leading slash before Windows drive letter (`/C:/...` -> `C:/...`)
          const winNormalized = decodedFsPath.replace(/^\/+([A-Za-z]:[\\/])/, "$1");
          const candidate = path.normalize(winNormalized);
          if (allowedOutsideFiles.has(candidate) && fs.existsSync(candidate)) {
            const rawContent = fs.readFileSync(candidate, "utf-8");
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/javascript; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache");
            res.end(`export default ${JSON.stringify(rawContent)};`);
            return;
          }
        }
        next();
      });
    },
  };
}

function slimMonacoPlugin() {
  const virtualId = "\0sanctuary-empty-monaco-feature";
  const blockedSuffixes = [
    "/languages/features/typescript/register.js",
    "/languages/features/css/register.js",
    "/languages/features/html/register.js",
  ];
  return {
    name: "sanctuary-slim-monaco",
    enforce: "pre" as const,
    resolveId(source: string, importer?: string) {
      if (!importer) return null;
      const normImporter = importer.replace(/\\/g, "/");
      if (!normImporter.includes("/monaco-editor/")) return null;
      const normSource = source.replace(/\\/g, "/");
      if (
        blockedSuffixes.some(
          (suffix) => normSource.endsWith(suffix) || normImporter.endsWith(suffix)
        )
      ) {
        return virtualId;
      }
      return null;
    },
    load(id: string) {
      if (id === virtualId) return "export {};";
      return null;
    },
  };
}

function loadSanctuaryForkOverlay(): Record<string, any> | null {
  try {
    const overlayPath = path.resolve(__dirname, "sanctuary.fork.json");
    if (!fs.existsSync(overlayPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(overlayPath, "utf-8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export default defineConfig(async () => ({
  plugins: [rawWorkspaceTextPlugin(), slimMonacoPlugin(), react(), devLexiconSyncPlugin()],
  define: {
    __SANCTUARY_DEV_TOKEN__: JSON.stringify(SANCTUARY_DEV_TOKEN),
    __SANCTUARY_FORK_CONFIG__: JSON.stringify(loadSanctuaryForkOverlay()),
  },

  clearScreen: false,
  resolve: {
    alias: [
      // Deno edge functions pin `npm:@noble/post-quantum@<ver>/*`; Vitest resolves the same pinned
      // package from node_modules so statutory hybrid-seal tests exercise the real ML-KEM code.
      {
        find: /^npm:@noble\/post-quantum@[0-9.]+\/(.*)$/,
        replacement: "@noble/post-quantum/$1",
      },
    ],
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: [
        "**/src-tauri/**",
        ...Object.values(DIRECTIVE_FILE_MAP).map((fileName) =>
          path.resolve(__dirname, "..", fileName).replace(/\\/g, "/")
        ),
        path.resolve(__dirname, "..", "schema.sql").replace(/\\/g, "/"),
        path.resolve(__dirname, "..", "schema_os.sql").replace(/\\/g, "/"),
      ],
      awaitWriteFinish: {
        stabilityThreshold: 60,
        pollInterval: 15,
      },
    },
    fs: {
      allow: [
        ".",
        ...Object.values(DIRECTIVE_FILE_MAP).map((fileName) =>
          path.resolve(__dirname, "..", fileName)
        ),
        path.resolve(__dirname, "..", "schema.sql"),
        path.resolve(__dirname, "..", "schema_os.sql"),
      ],
    },
  },
  optimizeDeps: {
    entries: [],
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "zustand",
      "zustand/react/shallow",
      "@supabase/supabase-js",
      "@tauri-apps/api/app",
      "@tauri-apps/api/core",
      "@tauri-apps/api/dpi",
      "@tauri-apps/api/event",
      "@tauri-apps/api/path",
      "@tauri-apps/api/webview",
      "@tauri-apps/api/webviewWindow",
      "@tauri-apps/api/window",
      "@tauri-apps/plugin-clipboard-manager",
      "@tauri-apps/plugin-dialog",
      "@tauri-apps/plugin-fs",
      "@tauri-apps/plugin-notification",
      "@tauri-apps/plugin-opener",
      "@tauri-apps/plugin-process",
      "@tauri-apps/plugin-updater",
      "react-markdown",
      "remark-breaks",
      "remark-gfm",
      "@tiptap/core",
      "@tiptap/extension-image",
      "@tiptap/extension-link",
      "@tiptap/pm/state",
      "@tiptap/pm/view",
      "@tiptap/react",
      "@tiptap/starter-kit",
      "tiptap-markdown",
      "nspell",
      "@monaco-editor/react",
    ],
    exclude: ["monaco-editor"],
  },
  build: {
    chunkSizeWarningLimit: 600,
    modulePreload: {
      resolveDependencies: (_filename, deps, { hostType }) =>
        hostType === "html"
          ? deps.filter((d) => !d.includes("monaco-") && !d.includes("tiptap-"))
          : deps,
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("monaco-editor") || id.includes("@monaco-editor")) {
            return "monaco";
          }
          if (
            id.includes("@tiptap") ||
            id.includes("prosemirror") ||
            id.includes("tiptap-markdown")
          ) {
            return "tiptap";
          }
          if (id.includes("@supabase")) {
            return "supabase";
          }
          if (
            id.includes("react-markdown") ||
            id.includes("remark-") ||
            id.includes("rehype-") ||
            id.includes("unified") ||
            id.includes("micromark") ||
            id.includes("mdast-") ||
            id.includes("hast-") ||
            id.includes("dompurify")
          ) {
            return "markdown";
          }
          if (id.includes("@tauri-apps")) {
            return "tauri";
          }
          if (
            id.includes("/react/") ||
            id.includes("\\react\\") ||
            id.includes("/react-dom/") ||
            id.includes("\\react-dom\\") ||
            id.includes("/scheduler/") ||
            id.includes("\\scheduler\\") ||
            id.includes("zustand")
          ) {
            return "vendor";
          }
          return undefined;
        },
      },
    },
  },
}));
