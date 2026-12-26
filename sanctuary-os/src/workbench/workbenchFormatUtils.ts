export type WorkbenchFormatKind = 'json' | 'jsonc' | 'ini' | 'toml' | 'yaml' | 'xml';

export interface FormatValidationProblem {
   line: number;
   column: number;
   message: string;
}

export function isSanctuaryTemplateObject(obj: any): boolean {
   const candidate = Array.isArray(obj) ? obj[0] : obj;
   return Boolean(
      candidate &&
      typeof candidate === 'object' &&
      typeof candidate.template_id === 'string' &&
      typeof candidate.target_file === 'string' &&
      Array.isArray(candidate.settings)
   );
}

export function isSanctuaryTemplateFileName(fileName?: string | null): boolean {
   if (!fileName) return false;
   return fileName.toLowerCase().endsWith('.sanctuary.template.json');
}

export function stripJsonCommentsAndTrailingCommas(input: string): string {
   let out = '';
   let inString = false;
   let stringChar = '"';
   let i = 0;
   const len = input.length;

   while (i < len) {
      const ch = input[i];
      const next = i + 1 < len ? input[i + 1] : '';

      if (inString) {
         out += ch;
         if (ch === '\\' && i + 1 < len) {
            out += input[i + 1];
            i += 2;
            continue;
         }
         if (ch === stringChar) {
            inString = false;
         }
         i++;
         continue;
      }

      if (ch === '"') {
         inString = true;
         stringChar = ch;
         out += ch;
         i++;
         continue;
      }

      // Single-line // comment -> replace with spaces to preserve character offsets & line numbers
      if (ch === '/' && next === '/') {
         out += '  ';
         i += 2;
         while (i < len && input[i] !== '\n') {
            out += input[i] === '\r' ? '\r' : ' ';
            i++;
         }
         continue;
      }

      // Multi-line /* ... */ comment -> replace non-newlines with spaces to preserve offsets & lines
      if (ch === '/' && next === '*') {
         out += '  ';
         i += 2;
         while (i < len && !(input[i] === '*' && input[i + 1] === '/')) {
            out += input[i] === '\n' || input[i] === '\r' ? input[i] : ' ';
            i++;
         }
         if (i < len) {
            out += '  ';
            i += 2;
         }
         continue;
      }

      out += ch;
      i++;
   }

   // Strip trailing commas before ] or } while preserving whitespace length
   return out.replace(/,(\s*[\]}])/g, ' $1');
}

export function isSanctuaryTemplateFile(
   file?: { name?: string; path?: string; isTemplate?: boolean } | null,
   parsedOrRaw?: any
): boolean {
   if (!file) return false;
   if (typeof file.isTemplate === 'boolean') return file.isTemplate;
   const nameOrPath = file.name || file.path || '';
   if (isSanctuaryTemplateFileName(nameOrPath)) return true;

   if (parsedOrRaw !== undefined && parsedOrRaw !== null) {
      if (typeof parsedOrRaw === 'string') {
         if (nameOrPath.toLowerCase().endsWith('.json')) {
            try {
               const cleaned = stripJsonCommentsAndTrailingCommas(parsedOrRaw);
               return isSanctuaryTemplateObject(JSON.parse(cleaned));
            } catch {
               return false;
            }
         }
         return false;
      }
      return isSanctuaryTemplateObject(parsedOrRaw);
   }
   return false;
}

export function detectWorkbenchFormat(fileName?: string | null, rawText?: string): WorkbenchFormatKind {
   const lower = (fileName || '').toLowerCase();
   if (lower.endsWith('.jsonc')) return 'jsonc';
   if (lower.endsWith('.json')) return 'json';
   if (lower.endsWith('.toml')) return 'toml';
   if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml';
   if (lower.endsWith('.xml') || lower.endsWith('.lsx') || lower.endsWith('.plist') || lower.endsWith('.config') || lower.endsWith('.xaml')) {
      return 'xml';
   }

   // Generic config extensions (.cfg, .conf, .txt, .ini, .properties) frequently store JSON/JSONC or XML payloads across game engines.
   // Sniff content structure before falling back to INI.
   const trimmed = (rawText || '').replace(/^\uFEFF/, '').trim();
   if (trimmed.startsWith('{')) {
      return 'jsonc';
   }
   if (trimmed.startsWith('[')) {
      if (!/^\[\s*[A-Za-z0-9_.\s-]+\s*\](?:\s*[#;].*)?(\r?\n|$)/.test(trimmed)) {
         return 'jsonc';
      }
      return 'ini';
   }
   if (trimmed.startsWith('<?xml') || /^<[A-Za-z_][\w:-]*(?:\s|>|\/)/.test(trimmed)) {
      return 'xml';
   }

   if (lower.endsWith('.ini') || lower.endsWith('.cfg') || lower.endsWith('.conf') || lower.endsWith('.properties') || lower.endsWith('.txt')) {
      return 'ini';
   }

   return 'ini';
}

export function detectMonacoLanguage(fileName?: string | null, rawText?: string): string {
   const fmt = detectWorkbenchFormat(fileName, rawText);
   switch (fmt) {
      case 'json':
      case 'jsonc':
         return 'json';
      case 'xml':
         return 'xml';
      case 'yaml':
         return 'yaml';
      case 'toml':
      case 'ini':
      default:
         return 'ini';
   }
}

export function parseScalarValue(rawVal: string): any {
   let valStr = rawVal.trim();
   // Strip unquoted inline comment (# or ;)
   if (!(valStr.startsWith('"') && valStr.endsWith('"')) && !(valStr.startsWith("'") && valStr.endsWith("'"))) {
      const commentIdx = valStr.search(/\s+[#;]/);
      if (commentIdx >= 0) {
         valStr = valStr.slice(0, commentIdx).trim();
      }
   }
   if (valStr.toLowerCase() === 'true') return true;
   if (valStr.toLowerCase() === 'false') return false;
   if (valStr !== '' && /^-?\d+(?:\.\d+)?$/.test(valStr)) {
      const n = Number(valStr);
      if (!Number.isNaN(n)) return n;
   }
   if (
      (valStr.startsWith('"') && valStr.endsWith('"') && valStr.length >= 2) ||
      (valStr.startsWith("'") && valStr.endsWith("'") && valStr.length >= 2)
   ) {
      return valStr.slice(1, -1);
   }
   if (valStr.startsWith('[') && valStr.endsWith(']')) {
      try {
         return JSON.parse(valStr.replace(/'/g, '"'));
      } catch {
         return valStr;
      }
   }
   return valStr;
}

/**
 * Parses `.ini` / `.cfg` files while preserving `[Section]` scoping.
 * Settings inside `[Section]` are keyed as `Section::Key`; root settings are keyed as `Key`.
 */
export function parseSectionedIni(content: string): { data: Record<string, any>; problems: FormatValidationProblem[] } {
   const obj: Record<string, any> = {};
   const problems: FormatValidationProblem[] = [];
   const lines = (content || '').split('\n');
   let currentSection = '';

   for (let idx = 0; idx < lines.length; idx++) {
      const rawLine = lines[idx];
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';') || trimmed.startsWith('//')) {
         continue;
      }

      const sectionMatch = trimmed.match(/^\[([^\]]*)\](?:\s*[#;].*)?$/);
      if (sectionMatch) {
         const secName = sectionMatch[1].trim();
         if (!secName) {
            problems.push({ line: idx + 1, column: 1, message: 'Empty [Section] header.' });
         } else {
            currentSection = secName;
         }
         continue;
      }

      // Only flag an unclosed [Section] header when '[' is immediately followed by a section identifier
      // (avoid false positives on plaintext keycode/reference tables such as "[   {   219" in trainerv.ini).
      if (/^\[[A-Za-z0-9_.\-/]/.test(trimmed) && !trimmed.includes(']')) {
         problems.push({ line: idx + 1, column: 1, message: 'Unclosed [Section] header.' });
         continue;
      }

      const kvMatch = rawLine.match(/^\s*([^#;=\[\]]+?)\s*=\s*(.*)$/);
      if (kvMatch) {
         const rawKey = kvMatch[1].trim();
         const compositeKey = currentSection ? `${currentSection}::${rawKey}` : rawKey;
         obj[compositeKey] = parseScalarValue(kvMatch[2]);
      }
   }

   return { data: obj, problems };
}

/**
 * Serializes modified settings back into an `.ini` / `.cfg` document while preserving
 * `[Section]` headers, comments, indentation, quoting, and inserting new keys under their `[Section]`.
 */
export function stringifySectionedIni(data: Record<string, any>, originalContent: string): string {
   const lines = (originalContent || '').split('\n');
   const updatedKeys = new Set<string>();
   const newLines: string[] = [];
   const sectionLastLineMap = new Map<string, number>();
   let firstSectionLineIdx = -1;
   let currentSection = '';

   const formatScalarForLine = (val: any, originalRhs?: string): string => {
      if (Array.isArray(val)) return JSON.stringify(val);
      if (typeof val === 'boolean' || typeof val === 'number') return String(val);
      const strVal = String(val ?? '');
      if (originalRhs !== undefined) {
         const trimmedOrig = originalRhs.trim();
         if (trimmedOrig.startsWith('"') && trimmedOrig.endsWith('"')) {
            return `"${strVal}"`;
         }
         if (trimmedOrig.startsWith("'") && trimmedOrig.endsWith("'")) {
            return `'${strVal}'`;
         }
      }
      return strVal;
   };

   for (const line of lines) {
      const trimmed = line.trim();
      const sectionMatch = trimmed.match(/^\[([^\]]+)\](?:\s*[#;].*)?$/);
      if (sectionMatch) {
         currentSection = sectionMatch[1].trim();
         if (firstSectionLineIdx === -1) {
            firstSectionLineIdx = newLines.length;
         }
         newLines.push(line);
         sectionLastLineMap.set(currentSection, newLines.length - 1);
         continue;
      }

      const kvMatch = line.match(/^(\s*)([^#;=\[\]]+?)(\s*=\s*)(.*)$/);
      if (kvMatch && !trimmed.startsWith('#') && !trimmed.startsWith(';') && !trimmed.startsWith('//')) {
         const indent = kvMatch[1];
         const rawKey = kvMatch[2].trim();
         const sep = kvMatch[3];
         const rhs = kvMatch[4];
         const compositeKey = currentSection ? `${currentSection}::${rawKey}` : rawKey;

         const hasComposite = Object.prototype.hasOwnProperty.call(data, compositeKey);
         const hasFallbackBare = !currentSection && Object.prototype.hasOwnProperty.call(data, rawKey);

         if (hasComposite || hasFallbackBare) {
            const nextVal = hasComposite ? data[compositeKey] : data[rawKey];
            // Preserve inline trailing comment if unquoted
            let trailingComment = '';
            const trimmedRhs = rhs.trim();
            if (!(trimmedRhs.startsWith('"') && trimmedRhs.endsWith('"')) && !(trimmedRhs.startsWith("'") && trimmedRhs.endsWith("'"))) {
               const commentMatch = rhs.match(/(\s+[#;].*)$/);
               if (commentMatch) trailingComment = commentMatch[1];
            }
            const formattedVal = formatScalarForLine(nextVal, rhs);
            newLines.push(`${indent}${rawKey}${sep}${formattedVal}${trailingComment}`);
            updatedKeys.add(compositeKey);
            if (!currentSection) updatedKeys.add(rawKey);
         } else {
            newLines.push(line);
         }
         if (currentSection) {
            sectionLastLineMap.set(currentSection, newLines.length - 1);
         }
         continue;
      }

      newLines.push(line);
   }

   // Group any newly added keys by section so sections are never flattened
   const pendingRoot: string[] = [];
   const pendingBySection = new Map<string, string[]>();

   for (const [fullKey, val] of Object.entries(data || {})) {
      if (updatedKeys.has(fullKey) || val === undefined || (typeof val === 'object' && val !== null && !Array.isArray(val))) {
         continue;
      }
      const sepIdx = fullKey.indexOf('::');
      if (sepIdx > 0) {
         const sec = fullKey.slice(0, sepIdx);
         const rawKey = fullKey.slice(sepIdx + 2);
         const list = pendingBySection.get(sec) || [];
         list.push(`${rawKey}=${formatScalarForLine(val)}`);
         pendingBySection.set(sec, list);
      } else {
         pendingRoot.push(`${fullKey}=${formatScalarForLine(val)}`);
      }
   }

   // Insert pending keys into existing sections (from bottom to top so line indices remain valid)
   const existingSectionInsertions: Array<{ insertAfter: number; linesToInsert: string[] }> = [];
   const brandNewSections: Array<{ section: string; linesToInsert: string[] }> = [];

   for (const [sec, kvLines] of pendingBySection.entries()) {
      const lastLine = sectionLastLineMap.get(sec);
      if (lastLine !== undefined) {
         existingSectionInsertions.push({ insertAfter: lastLine, linesToInsert: kvLines });
      } else {
         brandNewSections.push({ section: sec, linesToInsert: kvLines });
      }
   }

   existingSectionInsertions.sort((a, b) => b.insertAfter - a.insertAfter);
   for (const item of existingSectionInsertions) {
      newLines.splice(item.insertAfter + 1, 0, ...item.linesToInsert);
   }

   if (pendingRoot.length > 0) {
      if (firstSectionLineIdx >= 0) {
         newLines.splice(firstSectionLineIdx, 0, ...pendingRoot, '');
      } else {
         if (newLines.length > 0 && newLines[newLines.length - 1].trim() !== '') {
            newLines.push(...pendingRoot);
         } else {
            newLines.push(...pendingRoot);
         }
      }
   }

   for (const item of brandNewSections) {
      if (newLines.length > 0 && newLines[newLines.length - 1].trim() !== '') {
         newLines.push('');
      }
      newLines.push(`[${item.section}]`, ...item.linesToInsert);
   }

   return newLines.join('\n');
}

/**
 * Parses `.toml` files into nested objects (supporting `[table.subtable]`, scalars, arrays) with validation.
 */
export function parseTomlConfig(content: string): { data: Record<string, any>; problems: FormatValidationProblem[] } {
   const root: Record<string, any> = {};
   const problems: FormatValidationProblem[] = [];
   const lines = (content || '').split('\n');
   let currentTarget: Record<string, any> = root;

   const ensureTablePath = (segments: string[]): Record<string, any> => {
      let cursor = root;
      for (const seg of segments) {
         const cleanSeg = seg.replace(/^["']|["']$/g, '').trim();
         if (!cleanSeg) continue;
         if (!cursor[cleanSeg] || typeof cursor[cleanSeg] !== 'object' || Array.isArray(cursor[cleanSeg])) {
            cursor[cleanSeg] = {};
         }
         cursor = cursor[cleanSeg];
      }
      return cursor;
   };

   for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const arrayTableMatch = trimmed.match(/^\[\[([^\]]+)\]\]\s*(?:#.*)?$/);
      if (arrayTableMatch) {
         const segs = arrayTableMatch[1].split('.');
         currentTarget = ensureTablePath(segs);
         continue;
      }

      const tableMatch = trimmed.match(/^\[([^\]]+)\]\s*(?:#.*)?$/);
      if (tableMatch) {
         const segs = tableMatch[1].split('.');
         currentTarget = ensureTablePath(segs);
         continue;
      }

      if (trimmed.startsWith('[')) {
         problems.push({ line: idx + 1, column: 1, message: 'Malformed TOML [table] header.' });
         continue;
      }

      const kvMatch = trimmed.match(/^([A-Za-z0-9_."-]+?)\s*=\s*(.+)$/);
      if (!kvMatch) {
         problems.push({ line: idx + 1, column: 1, message: `Invalid TOML statement: "${trimmed.slice(0, 48)}"` });
         continue;
      }

      const keyPath = kvMatch[1].trim().split('.');
      const rawRhs = kvMatch[2].trim();
      const quoteCount = (rawRhs.match(/(?<!\\)"/g) || []).length;
      if (quoteCount % 2 !== 0) {
         problems.push({ line: idx + 1, column: line.indexOf('=') + 2, message: 'Unclosed double-quoted TOML string.' });
         continue;
      }

      let cursor = currentTarget;
      for (let k = 0; k < keyPath.length - 1; k++) {
         const part = keyPath[k].replace(/^["']|["']$/g, '');
         if (!cursor[part] || typeof cursor[part] !== 'object') cursor[part] = {};
         cursor = cursor[part];
      }
      const leafKey = keyPath[keyPath.length - 1].replace(/^["']|["']$/g, '');
      cursor[leafKey] = parseScalarValue(rawRhs);
   }

   return { data: root, problems };
}

function splitTrailingHashComment(rawRhs: string): { valuePart: string; commentPart: string } {
   let inDouble = false;
   let inSingle = false;
   for (let i = 0; i < rawRhs.length; i++) {
      const ch = rawRhs[i];
      if (inDouble) {
         if (ch === '\\' && i + 1 < rawRhs.length) {
            i++;
            continue;
         }
         if (ch === '"') inDouble = false;
      } else if (inSingle) {
         if (ch === "'") inSingle = false;
      } else {
         if (ch === '"') inDouble = true;
         else if (ch === "'") inSingle = true;
         else if (ch === '#') {
            return { valuePart: rawRhs.slice(0, i), commentPart: rawRhs.slice(i) };
         }
      }
   }
   return { valuePart: rawRhs, commentPart: '' };
}

function getNestedValue(obj: any, path: string[]): any {
   let cur = obj;
   for (const seg of path) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
      cur = cur[seg];
   }
   return cur;
}

function collectLeafEntries(obj: any, prefix: string[] = []): Array<{ path: string[]; value: any }> {
   const out: Array<{ path: string[]; value: any }> = [];
   if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
   for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      const nextPath = [...prefix, k];
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
         out.push(...collectLeafEntries(v, nextPath));
      } else {
         out.push({ path: nextPath, value: v });
      }
   }
   return out;
}

export function stringifyTomlConfig(data: Record<string, any>, originalContent?: string): string {
   const formatTomlValue = (val: any, origValuePart?: string): string => {
      if (typeof val === 'boolean' || typeof val === 'number') return String(val);
      if (Array.isArray(val)) return `[${val.map((item) => formatTomlValue(item)).join(', ')}]`;
      const strVal = String(val ?? '');
      const trimmedOrig = (origValuePart || '').trim();
      if (trimmedOrig.startsWith("'") && trimmedOrig.endsWith("'") && !strVal.includes("'")) {
         return `'${strVal}'`;
      }
      return JSON.stringify(strVal);
   };

   if (originalContent && originalContent.trim().length > 0) {
      const lines = originalContent.replace(/\r\n/g, '\n').split('\n');
      const newLines: string[] = [];
      const tableLastLineMap = new Map<string, number>();
      const updatedPaths = new Set<string>();
      let currentTable: string[] = [];
      let firstTableLineIdx = -1;

      const parsePathSegs = (rawHeader: string): string[] =>
         rawHeader
            .split('.')
            .map((s) => s.replace(/^["']|["']$/g, '').trim())
            .filter(Boolean);

      for (const rawLine of lines) {
         const trimmed = rawLine.trim();
         if (!trimmed || trimmed.startsWith('#')) {
            newLines.push(rawLine);
            continue;
         }

         const arrayMatch = trimmed.match(/^\[\[([^\]]+)\]\]\s*(?:#.*)?$/);
         const tableMatch = !arrayMatch ? trimmed.match(/^\[([^\]]+)\]\s*(?:#.*)?$/) : null;
         if (arrayMatch || tableMatch) {
            const rawHeader = (arrayMatch || tableMatch)![1];
            currentTable = parsePathSegs(rawHeader);
            if (firstTableLineIdx === -1) firstTableLineIdx = newLines.length;
            newLines.push(rawLine);
            tableLastLineMap.set(currentTable.join('::'), newLines.length - 1);
            continue;
         }

         const kvMatch = rawLine.match(/^(\s*)([A-Za-z0-9_."-]+?)(\s*=\s*)(.*)$/);
         if (kvMatch) {
            const [, indent, rawKeyExpr, sep, rhs] = kvMatch;
            const keyParts = parsePathSegs(rawKeyExpr);
            const fullPath = [...currentTable, ...keyParts];
            const pathKey = fullPath.join('::');
            const { valuePart, commentPart } = splitTrailingHashComment(rhs);
            const nextVal = getNestedValue(data, fullPath);
            if (nextVal !== undefined && (nextVal === null || typeof nextVal !== 'object' || Array.isArray(nextVal))) {
               const formatted = formatTomlValue(nextVal, valuePart);
               const trailingWs = valuePart.match(/(\s*)$/)?.[1] || (commentPart ? ' ' : '');
               newLines.push(`${indent}${rawKeyExpr.trim()}${sep}${formatted}${commentPart ? trailingWs + commentPart : ''}`);
               updatedPaths.add(pathKey);
            } else {
               newLines.push(rawLine);
            }
            if (currentTable.length > 0) {
               tableLastLineMap.set(currentTable.join('::'), newLines.length - 1);
            }
            continue;
         }

         newLines.push(rawLine);
      }

      const pendingRoot: string[] = [];
      const pendingByTable = new Map<string, { tableSegs: string[]; lines: string[] }>();
      for (const item of collectLeafEntries(data)) {
         const pathKey = item.path.join('::');
         if (updatedPaths.has(pathKey)) continue;
         const leafKey = item.path[item.path.length - 1];
         const safeKey = /^[A-Za-z0-9_-]+$/.test(leafKey) ? leafKey : JSON.stringify(leafKey);
         const stmt = `${safeKey} = ${formatTomlValue(item.value)}`;
         if (item.path.length === 1) {
            pendingRoot.push(stmt);
         } else {
            const tableSegs = item.path.slice(0, -1);
            const tableKey = tableSegs.join('::');
            if (!pendingByTable.has(tableKey)) {
               pendingByTable.set(tableKey, { tableSegs, lines: [] });
            }
            pendingByTable.get(tableKey)!.lines.push(stmt);
         }
      }

      const existingSplices: Array<{ insertAfter: number; linesToInsert: string[] }> = [];
      const newSections: Array<{ header: string; linesToInsert: string[] }> = [];
      for (const [tableKey, info] of pendingByTable.entries()) {
         const lineIdx = tableLastLineMap.get(tableKey);
         if (lineIdx !== undefined) {
            existingSplices.push({ insertAfter: lineIdx, linesToInsert: info.lines });
         } else {
            const safeHeader = info.tableSegs
               .map((s) => (/^[A-Za-z0-9_-]+$/.test(s) ? s : JSON.stringify(s)))
               .join('.');
            newSections.push({ header: safeHeader, linesToInsert: info.lines });
         }
      }

      existingSplices.sort((a, b) => b.insertAfter - a.insertAfter);
      for (const sp of existingSplices) {
         newLines.splice(sp.insertAfter + 1, 0, ...sp.linesToInsert);
      }
      if (pendingRoot.length > 0) {
         if (firstTableLineIdx >= 0) {
            newLines.splice(firstTableLineIdx, 0, ...pendingRoot, '');
         } else {
            newLines.push(...pendingRoot);
         }
      }
      for (const sec of newSections) {
         if (newLines.length > 0 && newLines[newLines.length - 1].trim() !== '') {
            newLines.push('');
         }
         newLines.push(`[${sec.header}]`, ...sec.linesToInsert);
      }

      const joined = newLines.join('\n');
      return joined.endsWith('\n') ? joined : `${joined}\n`;
   }

   const out: string[] = [];
   const emitTable = (obj: Record<string, any>, tablePath: string[]) => {
      const scalars: Array<[string, any]> = [];
      const subtables: Array<[string, Record<string, any>]> = [];

      for (const [k, v] of Object.entries(obj || {})) {
         if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
            subtables.push([k, v]);
         } else if (v !== undefined) {
            scalars.push([k, v]);
         }
      }

      if (tablePath.length > 0 && (scalars.length > 0 || subtables.length === 0)) {
         if (out.length > 0) out.push('');
         out.push(`[${tablePath.join('.')}]`);
      }

      for (const [k, v] of scalars) {
         const safeKey = /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
         out.push(`${safeKey} = ${formatTomlValue(v)}`);
      }

      for (const [k, sub] of subtables) {
         emitTable(sub, [...tablePath, k]);
      }
   };

   emitTable(data, []);
   return out.join('\n') + '\n';
}

/**
 * Parses `.yaml` / `.yml` config mappings & scalars with syntax validation.
 */
export function parseYamlConfig(content: string): { data: Record<string, any>; problems: FormatValidationProblem[] } {
   const root: Record<string, any> = {};
   const problems: FormatValidationProblem[] = [];
   const lines = (content || '').split('\n');
   const stack: Array<{ indent: number; obj: Record<string, any>; lastKey?: string }> = [{ indent: -1, obj: root }];

   for (let idx = 0; idx < lines.length; idx++) {
      const rawLine = lines[idx].replace(/\r$/, '');
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue;

      if (/^\t+/.test(rawLine)) {
         problems.push({ line: idx + 1, column: 1, message: 'YAML indentation must use spaces rather than tabs.' });
         continue;
      }

      const indentMatch = rawLine.match(/^(\s*)/);
      const indent = indentMatch ? indentMatch[1].length : 0;

      // List item under previous key
      if (trimmed.startsWith('- ')) {
         while (stack.length > 1 && indent < stack[stack.length - 1].indent) {
            stack.pop();
         }
         const top = stack[stack.length - 1];
         if (top.lastKey) {
            if (!Array.isArray(top.obj[top.lastKey])) {
               top.obj[top.lastKey] = [];
            }
            top.obj[top.lastKey].push(parseScalarValue(trimmed.slice(2)));
         }
         continue;
      }

      const colonIdx = trimmed.indexOf(':');
      if (colonIdx <= 0) {
         problems.push({ line: idx + 1, column: indent + 1, message: `Expected "key: value" mapping in YAML line.` });
         continue;
      }

      const rawKey = trimmed.slice(0, colonIdx).trim().replace(/^["']|["']$/g, '');
      const rhs = trimmed.slice(colonIdx + 1).trim();

      while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
         stack.pop();
      }
      const parent = stack[stack.length - 1];

      if (!rhs || rhs.startsWith('#')) {
         const childObj: Record<string, any> = {};
         parent.obj[rawKey] = childObj;
         parent.lastKey = rawKey;
         stack.push({ indent, obj: childObj });
      } else {
         parent.obj[rawKey] = parseScalarValue(rhs);
         parent.lastKey = rawKey;
      }
   }

   return { data: root, problems };
}

export function stringifyYamlConfig(data: Record<string, any>, indentLevel = 0, originalContent?: string): string {
   const pad = '  '.repeat(indentLevel);

   const formatYamlScalar = (val: any): string => {
      if (typeof val === 'boolean' || typeof val === 'number') return String(val);
      const s = String(val ?? '');
      if (s === '' || /[:#\[\]{}&*!|>'"%@`]/.test(s) || /^\s|\s$/.test(s)) {
         return JSON.stringify(s);
      }
      return s;
   };

   if (indentLevel === 0 && originalContent && originalContent.trim().length > 0) {
      const lines = originalContent.replace(/\r\n/g, '\n').split('\n');
      const newLines: string[] = [];
      const updatedPaths = new Set<string>();
      const stack: Array<{ indent: number; path: string[]; lastKey?: string }> = [{ indent: -1, path: [] }];
      const listState = new Map<string, { emitted: number; indentStr: string }>();
      let activeListKey: string | null = null;

      const flushListTail = (pathKey: string | null) => {
         if (!pathKey) return;
         const st = listState.get(pathKey);
         if (!st) return;
         const curArr = getNestedValue(data, pathKey.split('::'));
         if (Array.isArray(curArr) && st.emitted < curArr.length) {
            for (let k = st.emitted; k < curArr.length; k++) {
               newLines.push(`${st.indentStr}- ${formatYamlScalar(curArr[k])}`);
            }
         }
         activeListKey = null;
      };

      for (const rawLine of lines) {
         const trimmed = rawLine.trim();
         if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') {
            if (trimmed === '---' || trimmed === '...') flushListTail(activeListKey);
            newLines.push(rawLine);
            continue;
         }

         const indentMatch = rawLine.match(/^(\s*)/);
         const indentStr = indentMatch ? indentMatch[1] : '';
         const indent = indentStr.length;

         if (trimmed.startsWith('- ')) {
            while (stack.length > 1 && indent < stack[stack.length - 1].indent) {
               stack.pop();
            }
            const top = stack[stack.length - 1];
            if (top.lastKey) {
               const fullPath = [...top.path, top.lastKey];
               const pathKey = fullPath.join('::');
               if (activeListKey && activeListKey !== pathKey) {
                  flushListTail(activeListKey);
               }
               activeListKey = pathKey;
               const curArr = getNestedValue(data, fullPath);
               if (Array.isArray(curArr)) {
                  const st = listState.get(pathKey) || { emitted: 0, indentStr };
                  if (st.emitted < curArr.length) {
                     const { commentPart } = splitTrailingHashComment(trimmed.slice(2));
                     newLines.push(
                        `${indentStr}- ${formatYamlScalar(curArr[st.emitted])}${commentPart ? ' ' + commentPart : ''}`
                     );
                     st.emitted += 1;
                     listState.set(pathKey, st);
                     updatedPaths.add(pathKey);
                  }
               } else {
                  newLines.push(rawLine);
               }
            } else {
               newLines.push(rawLine);
            }
            continue;
         }

         flushListTail(activeListKey);

         const colonIdx = trimmed.indexOf(':');
         if (colonIdx <= 0) {
            newLines.push(rawLine);
            continue;
         }

         while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
            stack.pop();
         }
         const parent = stack[stack.length - 1];
         const rawKeyToken = trimmed.slice(0, colonIdx);
         const cleanKey = rawKeyToken.trim().replace(/^["']|["']$/g, '');
         const fullPath = [...parent.path, cleanKey];
         const pathKey = fullPath.join('::');
         const rhs = trimmed.slice(colonIdx + 1).trim();
         const { commentPart } = splitTrailingHashComment(rhs);

         parent.lastKey = cleanKey;
         const nextVal = getNestedValue(data, fullPath);

         if (!rhs || rhs.startsWith('#')) {
            if (Array.isArray(nextVal) && nextVal.length === 0) {
               newLines.push(`${indentStr}${rawKeyToken}: []${commentPart ? ' ' + commentPart : ''}`);
               updatedPaths.add(pathKey);
            } else {
               newLines.push(rawLine);
               stack.push({ indent, path: fullPath });
            }
         } else {
            if (nextVal !== undefined && (nextVal === null || typeof nextVal !== 'object')) {
               newLines.push(
                  `${indentStr}${rawKeyToken}: ${formatYamlScalar(nextVal)}${commentPart ? ' ' + commentPart : ''}`
               );
               updatedPaths.add(pathKey);
            } else if (Array.isArray(nextVal)) {
               newLines.push(
                  `${indentStr}${rawKeyToken}: [${nextVal.map(formatYamlScalar).join(', ')}]${commentPart ? ' ' + commentPart : ''}`
               );
               updatedPaths.add(pathKey);
            } else {
               newLines.push(rawLine);
            }
         }
      }

      flushListTail(activeListKey);

      const appendMissingKeys = (obj: any, pathPrefix: string[], padLevel: number) => {
         if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
         for (const [k, v] of Object.entries(obj)) {
            if (v === undefined) continue;
            const fullPath = [...pathPrefix, k];
            const pk = fullPath.join('::');
            if (updatedPaths.has(pk)) continue;
            if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
               const childLeaves = collectLeafEntries(v, fullPath).some((l) => !updatedPaths.has(l.path.join('::')));
               if (!childLeaves) continue;
               const childNested = stringifyYamlConfig(v, padLevel + 1);
               newLines.push(`${'  '.repeat(padLevel)}${k}:`);
               if (childNested) newLines.push(childNested);
               collectLeafEntries(v, fullPath).forEach((l) => updatedPaths.add(l.path.join('::')));
            } else if (Array.isArray(v)) {
               if (v.length === 0) {
                  newLines.push(`${'  '.repeat(padLevel)}${k}: []`);
               } else {
                  newLines.push(`${'  '.repeat(padLevel)}${k}:`);
                  v.forEach((item) => newLines.push(`${'  '.repeat(padLevel + 1)}- ${formatYamlScalar(item)}`));
               }
               updatedPaths.add(pk);
            } else {
               newLines.push(`${'  '.repeat(padLevel)}${k}: ${formatYamlScalar(v)}`);
               updatedPaths.add(pk);
            }
         }
      };

      appendMissingKeys(data, [], 0);
      const joined = newLines.join('\n');
      return joined.endsWith('\n') ? joined : `${joined}\n`;
   }

   const lines: string[] = [];
   for (const [k, v] of Object.entries(data || {})) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
         if (v.length === 0) {
            lines.push(`${pad}${k}: []`);
         } else {
            lines.push(`${pad}${k}:`);
            for (const item of v) {
               lines.push(`${pad}  - ${formatYamlScalar(item)}`);
            }
         }
      } else if (v !== null && typeof v === 'object') {
         lines.push(`${pad}${k}:`);
         const nested = stringifyYamlConfig(v, indentLevel + 1);
         if (nested) lines.push(nested);
      } else {
         lines.push(`${pad}${k}: ${formatYamlScalar(v)}`);
      }
   }

   return lines.join('\n');
}

/**
 * Validates and parses XML config files via DOMParser into structured key-value paths.
 */
export function parseXmlConfig(content: string): { data: Record<string, any>; problems: FormatValidationProblem[] } {
   const trimmed = (content || '').trim();
   if (!trimmed) return { data: {}, problems: [] };

   if (typeof DOMParser === 'undefined') {
      return { data: {}, problems: [] };
   }

   const parser = new DOMParser();
   const doc = parser.parseFromString(content, 'application/xml');
   const errNode = doc.querySelector('parsererror');
   if (errNode) {
      const errText = errNode.textContent || 'Invalid XML syntax.';
      const lineMatch = errText.match(/line\s+(\d+)/i);
      const colMatch = errText.match(/column\s+(\d+)/i);
      return {
         data: {},
         problems: [{
            line: lineMatch ? parseInt(lineMatch[1], 10) : 1,
            column: colMatch ? parseInt(colMatch[1], 10) : 1,
            message: errText.replace(/\s+/g, ' ').trim().slice(0, 180)
         }]
      };
   }

   const result: Record<string, any> = {};
   const walkElement = (el: Element, target: Record<string, any>) => {
      for (const attr of Array.from(el.attributes)) {
         target[`@${attr.name}`] = parseScalarValue(attr.value);
      }
      const children = Array.from(el.children);
      if (children.length === 0) {
         const text = (el.textContent || '').trim();
         if (el.attributes.length === 0) {
            return parseScalarValue(text);
         }
         if (text) {
            target['#text'] = parseScalarValue(text);
         }
         return target;
      }

      const tagCounts = new Map<string, number>();
      for (const c of children) {
         tagCounts.set(c.tagName, (tagCounts.get(c.tagName) || 0) + 1);
      }
      const seenIdx = new Map<string, number>();

      for (const c of children) {
         const idAttr = c.getAttribute('id') || c.getAttribute('key') || c.getAttribute('name');
         let childKey = c.tagName;
         if ((tagCounts.get(c.tagName) || 0) > 1) {
            const idx = seenIdx.get(c.tagName) || 0;
            seenIdx.set(c.tagName, idx + 1);
            childKey = idAttr ? `${c.tagName}[${idAttr}]` : `${c.tagName}[${idx}]`;
         }
         const childObj: Record<string, any> = {};
         target[childKey] = walkElement(c, childObj);
      }
      return target;
   };

   if (doc.documentElement) {
      const rootObj: Record<string, any> = {};
      result[doc.documentElement.tagName] = walkElement(doc.documentElement, rootObj);
   }

   return { data: result, problems: [] };
}

export function stringifyXmlFromModifiedData(data: Record<string, any>, originalContent: string): string {
   if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') {
      return originalContent;
   }
   const parser = new DOMParser();
   const doc = parser.parseFromString(originalContent, 'application/xml');
   if (doc.querySelector('parsererror') || !doc.documentElement) {
      return originalContent;
   }

   const applyElement = (el: Element, nodeVal: any) => {
      if (nodeVal === undefined || nodeVal === null) return;
      if (typeof nodeVal !== 'object' || Array.isArray(nodeVal)) {
         el.textContent = String(nodeVal);
         return;
      }
      for (const [k, v] of Object.entries(nodeVal)) {
         if (k.startsWith('@')) {
            el.setAttribute(k.slice(1), String(v ?? ''));
         } else if (k === '#text') {
            el.textContent = String(v ?? '');
         }
      }
      const children = Array.from(el.children);
      const tagCounts = new Map<string, number>();
      for (const c of children) {
         tagCounts.set(c.tagName, (tagCounts.get(c.tagName) || 0) + 1);
      }
      const seenIdx = new Map<string, number>();
      for (const c of children) {
         const idAttr = c.getAttribute('id') || c.getAttribute('key') || c.getAttribute('name');
         let childKey = c.tagName;
         if ((tagCounts.get(c.tagName) || 0) > 1) {
            const idx = seenIdx.get(c.tagName) || 0;
            seenIdx.set(c.tagName, idx + 1);
            childKey = idAttr ? `${c.tagName}[${idAttr}]` : `${c.tagName}[${idx}]`;
         }
         if (Object.prototype.hasOwnProperty.call(nodeVal, childKey)) {
            applyElement(c, nodeVal[childKey]);
         }
      }
   };

   const rootTag = doc.documentElement.tagName;
   if (data && Object.prototype.hasOwnProperty.call(data, rootTag)) {
      applyElement(doc.documentElement, data[rootTag]);
   }
   return new XMLSerializer().serializeToString(doc);
}

export function parseStructuredConfig(
   content: string,
   fileName?: string | null
): { format: WorkbenchFormatKind; data: any; problems: FormatValidationProblem[] } {
   const format = detectWorkbenchFormat(fileName, content);
   if (format === 'json' || format === 'jsonc') {
      const trimmed = (content || '').trim();
      if (!trimmed) return { format, data: {}, problems: [] };
      try {
         const cleaned = stripJsonCommentsAndTrailingCommas(content);
         return { format, data: JSON.parse(cleaned), problems: [] };
      } catch (err: any) {
         let line = 1;
         let col = 1;
         const match = err?.message?.match(/at position (\d+)/);
         if (match) {
            const pos = parseInt(match[1], 10);
            const upTo = content.slice(0, pos);
            const lines = upTo.split('\n');
            line = lines.length;
            col = lines[lines.length - 1].length + 1;
         }
         return { format, data: null, problems: [{ line, column: col, message: err?.message || 'Invalid JSON syntax.' }] };
      }
   }
   if (format === 'toml') {
      const res = parseTomlConfig(content);
      return { format, ...res };
   }
   if (format === 'yaml') {
      const res = parseYamlConfig(content);
      return { format, ...res };
   }
   if (format === 'xml') {
      const res = parseXmlConfig(content);
      return { format, ...res };
   }
   const res = parseSectionedIni(content);
   return { format: 'ini', ...res };
}

export function stringifyJsoncPreservingComments(data: any, originalContent: string): string {
   if (!originalContent || !originalContent.trim() || !data || typeof data !== 'object' || Array.isArray(data)) {
      return JSON.stringify(data, null, 2);
   }

   const len = originalContent.length;
   let pos = 0;

   const skipWsAndComments = () => {
      while (pos < len) {
         const c = originalContent[pos];
         if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
            pos++;
            continue;
         }
         if (c === '/' && originalContent[pos + 1] === '/') {
            pos += 2;
            while (pos < len && originalContent[pos] !== '\n') pos++;
            continue;
         }
         if (c === '/' && originalContent[pos + 1] === '*') {
            pos += 2;
            while (pos < len && !(originalContent[pos] === '*' && originalContent[pos + 1] === '/')) pos++;
            if (pos < len) pos += 2;
            continue;
         }
         break;
      }
   };

   const readJsonString = (): { value: string; start: number; end: number } | null => {
      if (originalContent[pos] !== '"') return null;
      const start = pos;
      pos++;
      while (pos < len) {
         const ch = originalContent[pos];
         if (ch === '\\') {
            pos += 2;
            continue;
         }
         if (ch === '"') {
            pos++;
            const raw = originalContent.slice(start, pos);
            try {
               return { value: JSON.parse(raw), start, end: pos };
            } catch {
               return { value: raw.slice(1, -1), start, end: pos };
            }
         }
         pos++;
      }
      return null;
   };

   const skipBalancedValue = (): { start: number; end: number } => {
      const start = pos;
      const ch = originalContent[pos];
      if (ch === '"') {
         readJsonString();
         return { start, end: pos };
      }
      if (ch === '{' || ch === '[') {
         const stack: string[] = [ch];
         pos++;
         while (pos < len && stack.length > 0) {
            const c = originalContent[pos];
            if (c === '"') {
               readJsonString();
               continue;
            }
            if (c === '/' && originalContent[pos + 1] === '/') {
               pos += 2;
               while (pos < len && originalContent[pos] !== '\n') pos++;
               continue;
            }
            if (c === '/' && originalContent[pos + 1] === '*') {
               pos += 2;
               while (pos < len && !(originalContent[pos] === '*' && originalContent[pos + 1] === '/')) pos++;
               if (pos < len) pos += 2;
               continue;
            }
            if (c === '{' || c === '[') stack.push(c);
            else if ((c === '}' && stack[stack.length - 1] === '{') || (c === ']' && stack[stack.length - 1] === '[')) {
               stack.pop();
            }
            pos++;
         }
         return { start, end: pos };
      }
      while (pos < len && !/[,}\]\s/]/.test(originalContent[pos])) {
         pos++;
      }
      return { start, end: pos };
   };

   const getLineIndentAt = (idx: number): string => {
      const lineStart = originalContent.lastIndexOf('\n', idx - 1) + 1;
      const m = originalContent.slice(lineStart, idx).match(/^(\s*)/);
      return m ? m[1] : '  ';
   };

   const formatJsonWithIndent = (val: any, baseIndent: string): string => {
      const raw = JSON.stringify(val, null, 2);
      if (!raw.includes('\n')) return raw;
      return raw.replace(/\n/g, `\n${baseIndent}`);
   };

   const edits: Array<{ start: number; end: number; text: string }> = [];

   const walkObject = (objData: Record<string, any>): boolean => {
      skipWsAndComments();
      if (originalContent[pos] !== '{') return false;
      pos++;
      const seenKeys = new Set<string>();
      let lastPropEnd = -1;
      let sampleIndent = '  ';
      let hasCommaAfterLast = true;

      while (pos < len) {
         skipWsAndComments();
         if (originalContent[pos] === '}') {
            const closeIdx = pos;
            pos++;
            const newEntries = Object.entries(objData).filter(
               ([k, v]) => !seenKeys.has(k) && v !== undefined
            );
            if (newEntries.length > 0) {
               const closeIndent = getLineIndentAt(closeIdx);
               const propIndent = sampleIndent.length > closeIndent.length ? sampleIndent : `${closeIndent}  `;
               const rendered = newEntries
                  .map(([k, v]) => `${propIndent}${JSON.stringify(k)}: ${formatJsonWithIndent(v, propIndent)}`)
                  .join(',\n');
               if (lastPropEnd >= 0) {
                  const prefix = hasCommaAfterLast ? '\n' : ',\n';
                  edits.push({
                     start: lastPropEnd,
                     end: lastPropEnd,
                     text: `${prefix}${rendered}`,
                  });
               } else {
                  edits.push({
                     start: closeIdx,
                     end: closeIdx,
                     text: `\n${rendered}\n${closeIndent}`,
                  });
               }
            }
            return true;
         }

         const keyTok = readJsonString();
         if (!keyTok) return false;
         sampleIndent = getLineIndentAt(keyTok.start);
         seenKeys.add(keyTok.value);
         skipWsAndComments();
         if (originalContent[pos] !== ':') return false;
         pos++;
         skipWsAndComments();

         const hasNextVal = Object.prototype.hasOwnProperty.call(objData, keyTok.value) && objData[keyTok.value] !== undefined;
         const nextVal = hasNextVal ? objData[keyTok.value] : undefined;

         if (originalContent[pos] === '{' && nextVal !== null && typeof nextVal === 'object' && !Array.isArray(nextVal)) {
            if (!walkObject(nextVal)) return false;
            lastPropEnd = pos;
         } else {
            const span = skipBalancedValue();
            lastPropEnd = span.end;
            if (hasNextVal) {
               const existingRaw = originalContent.slice(span.start, span.end);
               let parsedExisting: any = Symbol.for('unparsed');
               try {
                  parsedExisting = JSON.parse(stripJsonCommentsAndTrailingCommas(existingRaw));
               } catch {}
               if (JSON.stringify(parsedExisting) !== JSON.stringify(nextVal)) {
                  edits.push({
                     start: span.start,
                     end: span.end,
                     text: formatJsonWithIndent(nextVal, sampleIndent),
                  });
               }
            }
         }

         skipWsAndComments();
         if (originalContent[pos] === ',') {
            lastPropEnd = pos + 1;
            hasCommaAfterLast = true;
            pos++;
         } else {
            hasCommaAfterLast = false;
         }
      }
      return false;
   };

   if (!walkObject(data)) {
      return JSON.stringify(data, null, 2);
   }
   edits.sort((a, b) => b.start - a.start);
   let result = originalContent;
   for (const e of edits) {
      result = result.slice(0, e.start) + e.text + result.slice(e.end);
   }
   return result;
}

export function stringifyStructuredConfig(
   data: any,
   originalContent: string,
   fileName?: string | null
): string {
   const format = detectWorkbenchFormat(fileName, originalContent);
   if (format === 'json' || format === 'jsonc') {
      if (format === 'jsonc' || /(?:^|\s)\/\/|\/\*/.test(originalContent || '')) {
         return stringifyJsoncPreservingComments(data, originalContent);
      }
      return JSON.stringify(data, null, 2);
   }
   if (format === 'toml') {
      return stringifyTomlConfig(data, originalContent);
   }
   if (format === 'yaml') {
      return stringifyYamlConfig(data, 0, originalContent);
   }
   if (format === 'xml') {
      return stringifyXmlFromModifiedData(data, originalContent);
   }
   return stringifySectionedIni(data, originalContent);
}

/**
 * Reads a setting value from `dataSource` supporting both `Section::Key` flat composite keys
 * (even when `Section` contains dots) and `.`-separated nested object paths.
 */
export function readDataPathValue(dataSource: any, dataPath: string): any {
   if (!dataSource || !dataPath) return undefined;
   if (Object.prototype.hasOwnProperty.call(dataSource, dataPath)) {
      return dataSource[dataPath];
   }
   if (dataPath.includes('::')) {
      return dataSource[dataPath];
   }
   return dataPath.split('.').reduce((o: any, i: string) => o?.[i], dataSource);
}

/**
 * Writes a setting value into a cloned `dataSource`, preserving `Section::Key` composite keys
 * without splitting section names on `.`.
 */
export function writeDataPathValue(targetObj: any, dataPath: string, value: any): void {
   if (!targetObj || !dataPath) return;
   if (dataPath.includes('::') || Object.prototype.hasOwnProperty.call(targetObj, dataPath)) {
      const currentValue = targetObj[dataPath];
      targetObj[dataPath] = typeof value === 'function' ? value(currentValue) : value;
      return;
   }
   const parts = dataPath.split('.');
   let current = targetObj;
   for (let i = 0; i < parts.length - 1; i++) {
      if (!current[parts[i]] || typeof current[parts[i]] !== 'object') {
         current[parts[i]] = {};
      }
      current = current[parts[i]];
   }
   const leaf = parts[parts.length - 1];
   const currentValue = current[leaf];
   current[leaf] = typeof value === 'function' ? value(currentValue) : value;
}
