/**
 * SAPSearch handler — repository search (text, tadir lookup, info-system) + query transliteration
 * helpers.
 */

import type { AdtClient } from '../adt/client.js';
import { DataSourcePolicyError } from '../adt/data-source-policy.js';
import { AdtApiError } from '../adt/errors.js';
import { classifyTextSearchError, probeTextSearch } from '../adt/features.js';
import { filterIncludeHits, isIncludeSearchType, requiresUnfilteredIncludeSearch } from '../adt/include-search.js';
import { internalOperationDenial } from '../adt/internal-data-operations.js';
import { clampSearchResults, MAX_SEARCH_RESULTS } from '../adt/text-search.js';
import type { AdtObjectLookupResult, AdtSearchResult } from '../adt/types.js';
import { cacheFeatureEvidence, getCachedFeatures } from './feature-cache.js';
import { normalizeObjectType, normalizeSearchObjectType } from './object-types.js';
import { errorResult, type ToolResult, textResult, toolJson } from './shared.js';

// ─── Search Helpers ─────────────────────────────────────────────────

/**
 * Transliterate non-ASCII characters in search queries.
 * SAP object names are ASCII-only, so umlauts and accented characters
 * never appear in object names. This prevents wasted searches with
 * German terms like "*Schätzung*" that silently return empty results.
 */
export function transliterateQuery(query: string): { normalized: string; changed: boolean } {
  // Explicit German umlaut replacements (must come before NFD decomposition)
  let result = query
    .replace(/ä/g, 'AE')
    .replace(/Ä/g, 'AE')
    .replace(/ö/g, 'OE')
    .replace(/Ö/g, 'OE')
    .replace(/ü/g, 'UE')
    .replace(/Ü/g, 'UE')
    .replace(/ß/g, 'SS');

  // General fallback: strip remaining diacritics (é→e, ñ→n, etc.)
  result = result.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  return { normalized: result, changed: result !== query };
}

/**
 * Detect if a search query looks like a field/column name rather than
 * an object name. Field names are short, uppercase, and typically don't
 * start with Z/Y (which are custom object prefixes).
 */
export function looksLikeFieldName(query: string): boolean {
  // Wildcard patterns are object searches, not field names
  if (query.includes('*')) return false;
  if (query.length === 0 || query.length > 15) return false;
  // Must be uppercase letters, digits, underscores only
  if (!/^[A-Z0-9_]+$/.test(query)) return false;
  // Z/Y prefix → more likely an object name
  if (/^[ZY]/.test(query)) return false;
  return true;
}

export async function handleSAPSearch(
  client: AdtClient,
  args: Record<string, unknown>,
  minimalErrors: boolean,
): Promise<ToolResult> {
  const rawQuery = String(args.query ?? '');
  const maxResults = Number(args.maxResults ?? 100);
  const searchType = String(args.searchType ?? 'object');

  if (searchType === 'tadir_lookup') {
    const names = extractLookupNames(rawQuery, args.names);
    if (names.length === 0) {
      return errorResult('SAPSearch(searchType="tadir_lookup") requires names[] or query with at least one name.');
    }
    const objectTypes = extractLookupObjectTypes(args.objectType, args.objectTypes);
    const dbObjectTypes = [...new Set(objectTypes.map(normalizeObjectType))];
    const rawSource = typeof args.source === 'string' ? args.source.toLowerCase() : 'adt';
    const source: 'adt' | 'db' | 'both' =
      rawSource === 'db' || rawSource === 'both' ? (rawSource as 'db' | 'both') : 'adt';

    // Stamp each match with provenance so a merged 'both' result is unambiguous and
    // viewer tooling can colour-code ghost rows. The DB path already stamps `_origin:'db'`
    // (see `lookupObjectsViaDb`); we stamp ADT matches here.
    const tagOrigin = (lookups: AdtObjectLookupResult[], origin: 'adt' | 'db'): AdtObjectLookupResult[] =>
      lookups.map((l) => ({
        ...l,
        matches: l.matches.map((m) => ({ ...m, _origin: m._origin ?? origin })),
      }));

    let finalLookups: AdtObjectLookupResult[];
    const wildcardNames = names.filter((name) => name.includes('*'));
    const warnings: string[] = [];
    let splitBrain: string[] = [];

    if (source === 'adt') {
      finalLookups = tagOrigin(await client.lookupObjects(names, { maxResults, objectTypes }), 'adt');
    } else if (source === 'db') {
      // TADIR is a declared internal source; if policy blocks it, tell the model to use source="adt"
      // rather than surfacing a bare policy error with no route forward.
      // The 'db' path bypasses ADT info-system entirely; `lookupObjectsViaDb` already
      // tags matches with `_origin:'db'`. Safety/scope gating runs at handleToolCall
      // and in client.runQuery (FreeSQL operation), so unauthorized callers never reach here.
      try {
        finalLookups = await client.lookupObjectsViaDb(names, { maxResults, objectTypes: dbObjectTypes });
      } catch (error) {
        if (error instanceof DataSourcePolicyError) {
          return errorResult(internalOperationDenial('tadir_lookup_db', error, minimalErrors));
        }
        throw error;
      }
    } else {
      // 'both' — parallel ADT + DB, merge per name with dedupe.
      let adtLookups: AdtObjectLookupResult[];
      let dbLookups: AdtObjectLookupResult[];
      try {
        [adtLookups, dbLookups] = await Promise.all([
          client.lookupObjects(names, { maxResults, objectTypes }).then((r) => tagOrigin(r, 'adt')),
          client.lookupObjectsViaDb(names, { maxResults, objectTypes: dbObjectTypes }),
        ]);
      } catch (error) {
        if (error instanceof DataSourcePolicyError) {
          return errorResult(internalOperationDenial('tadir_lookup_db', error, minimalErrors));
        }
        throw error;
      }

      const dbByName = new Map(dbLookups.map((l) => [l.name.toUpperCase(), l]));
      const adtByName = new Map(adtLookups.map((l) => [l.name.toUpperCase(), l]));

      finalLookups = names.map((rawName) => {
        const upper = rawName.toUpperCase();
        const adt = adtByName.get(upper);
        const db = dbByName.get(upper);
        const adtMatches = adt?.matches ?? [];
        const dbMatches = db?.matches ?? [];

        // Dedupe by (baseObjectType, objectName) — TADIR stores bare types ('DDLS')
        // while ADT info-system returns slash-form ('DDLS/DF'). Stripping the suffix
        // keeps the same logical object from appearing twice in the merged matches.
        // Preserve the more-specific slash form when both originate from ADT+DB.
        const seen = new Map<string, AdtSearchResult>();
        const baseKey = (m: AdtSearchResult): string =>
          `${(m.objectType.split('/')[0] || m.objectType).toUpperCase()}\x00${m.objectName.toUpperCase()}`;
        for (const m of adtMatches) seen.set(baseKey(m), m);
        for (const m of dbMatches) {
          const k = baseKey(m);
          if (!seen.has(k)) seen.set(k, m);
        }
        const mergedMatches = [...seen.values()];

        // Split-brain detection: an object is divergent if exactly one source has matches.
        // (Zero matches on both sides = consistent absence; matches on both = consistent presence.)
        // A row deleted in an unreleased request (DELFLAG) is absent for ADT as well: no divergence.
        if (adtMatches.length > 0 !== dbMatches.some((m) => !m.deleted)) {
          splitBrain.push(rawName);
        }

        return { name: rawName, found: mergedMatches.some((m) => !m.deleted), matches: mergedMatches };
      });

      // Compose human-friendly warnings per split-brain name. Keep them grounded in
      // the most common cause (TADIR ghost from aborted create/delete) so LLM clients
      // can suggest the right cleanup path without inventing a new pointer.
      for (const name of splitBrain) {
        const adt = adtByName.get(name.toUpperCase());
        const db = dbByName.get(name.toUpperCase());
        const adtHas = (adt?.matches.length ?? 0) > 0;
        const dbHas = db?.matches.some((m) => !m.deleted) ?? false;
        if (dbHas && !adtHas) {
          warnings.push(
            `${name} exists in TADIR (DB) but ADT cannot resolve it — likely a TADIR ghost from an aborted create/delete cycle. Consider RS_DD_TADIR_CLEANUP or manual SE03 cleanup.`,
          );
        } else if (adtHas && !dbHas) {
          warnings.push(
            `${name} resolves via ADT but is not present in the TADIR row scan — likely a release-time mismatch or a type filter excluding the row. Re-run with broader objectTypes or no filter to confirm.`,
          );
        }
      }
    }

    for (const lookup of finalLookups) {
      if (lookup.matches.length > 0 && lookup.matches.every((m) => m.deleted)) {
        warnings.push(
          `${lookup.name} is deleted (TADIR DELFLAG='X'); the deletion is recorded in a request that is not released yet.`,
        );
      }
    }

    // Dedupe split-brain names (defensive; merge loop should already avoid duplicates).
    splitBrain = [...new Set(splitBrain)];

    if (wildcardNames.length > 0) {
      warnings.push(
        `tadir_lookup performs exact-name lookup; wildcard characters are treated literally for: ${wildcardNames.join(', ')}`,
      );
    }

    const missing = finalLookups.filter((l) => !l.found).map((l) => l.name);
    const matchCount = finalLookups.reduce((count, lookup) => count + lookup.matches.length, 0);

    const payload: Record<string, unknown> = { count: matchCount, lookups: finalLookups, missing };
    if (splitBrain.length > 0) payload.splitBrain = splitBrain;
    if (warnings.length > 0) payload.warnings = warnings;

    return textResult(toolJson(payload));
  }

  if (searchType === 'source_code') {
    // Source code search: do NOT transliterate — source can contain umlauts in strings/comments
    const cachedTextSearch = getCachedFeatures()?.textSearch;
    const textSearch = cachedTextSearch ?? (await probeTextSearch(client.http));
    cacheFeatureEvidence({ textSearch }, true);
    if (!textSearch.available && (cachedTextSearch || textSearch.unsupported)) {
      return errorResult(
        `Source code search is not available on this SAP system. ${textSearch.reason ?? ''}` +
          `\nUse SAPSearch with searchType="object" to search by object name instead, or use SAPQuery to search metadata tables.`,
      );
    }
    const objectType = args.objectType ? normalizeObjectType(String(args.objectType)) : undefined;
    const packageName = args.packageName as string | undefined;
    try {
      const results = await client.searchSource(rawQuery, maxResults, objectType, packageName);
      cacheFeatureEvidence({ textSearch: { available: true } }, true);
      return textResult(toolJson(results));
    } catch (err) {
      if (err instanceof AdtApiError) {
        const permanentCodes = [401, 403, 404, 501];
        const classified = classifyTextSearchError(err.statusCode, err.responseBody);
        if (permanentCodes.includes(err.statusCode) || classified.unsupported) {
          cacheFeatureEvidence({ textSearch: classified }, true);
          return errorResult(
            `Source code search is not available on this SAP system. ${classified.reason ?? ''}` +
              `\nUse SAPSearch with searchType="object" to search by object name instead, or use SAPQuery to search metadata tables.`,
          );
        }
      }
      throw err;
    }
  }

  // Object search: transliterate non-ASCII (SAP object names are ASCII-only)
  const { normalized: query, changed: wasTransliterated } = transliterateQuery(rawQuery);
  const transliterationNote = wasTransliterated
    ? `Note: Query contained non-ASCII characters. Transliterated "${rawQuery}" → "${query}" (SAP object names are ASCII-only).\n\n`
    : '';

  const objectType = typeof args.objectType === 'string' ? normalizeSearchObjectType(args.objectType) : undefined;
  let results: AdtSearchResult[];
  let truncationNote = '';
  try {
    if (requiresUnfilteredIncludeSearch(objectType)) {
      // SAP's quickSearch type filter is unreliable for include types (see include-search.ts): fetch unfiltered
      // at the cap and filter here.
      const all = await client.searchObject(query, MAX_SEARCH_RESULTS);
      results = filterIncludeHits(all, objectType).slice(0, clampSearchResults(maxResults, 100));
      if (all.length >= MAX_SEARCH_RESULTS) {
        truncationNote = `Note: the unfiltered search hit its ${MAX_SEARCH_RESULTS}-result cap before objectType="${objectType}" was applied, so matching includes may be missing. Narrow the query pattern.\n\n`;
      }
    } else {
      results = await client.searchObject(query, maxResults, objectType);
    }
  } catch (error) {
    if (
      objectType &&
      !requiresUnfilteredIncludeSearch(objectType) &&
      error instanceof AdtApiError &&
      error.statusCode === 406
    ) {
      return errorResult(
        `SAP rejected the object search with objectType="${objectType}". Verify that this system supports the ADT type ` +
          '(for example CLAS, CLAS/OC, DDLS/DF or UIAC), or explicitly omit objectType to search without a type filter.',
      );
    }
    throw error;
  }
  if (Array.isArray(results) && results.length === 0) {
    let hint =
      '[]' +
      '\n\n' +
      transliterationNote +
      truncationNote +
      'No objects found. If searching for custom objects, try Z* or Y* prefixes (e.g., "Z*ESTIM*"). ' +
      'If you already found objects in a package, use SAPRead with type=DEVC to list all package contents instead of more searches.';
    if (objectType) hint += `\nobjectType="${objectType}" was applied; omit it to search all types.`;
    if (looksLikeFieldName(query)) {
      const stripped = query.replace(/\*/g, '');
      hint += `\nThis looks like a field/column name. Use SAPQuery("SELECT fieldname, rollname, domname FROM dd03l WHERE fieldname = '${stripped}'") or SAPRead(type='DDLS', include='elements') to find fields.`;
    }
    return textResult(hint);
  }
  return textResult(transliterationNote + truncationNote + toolJson(results));
}

function extractLookupNames(query: string, rawNames: unknown): string[] {
  const fromNames = Array.isArray(rawNames) ? rawNames.map((n) => String(n).trim()).filter(Boolean) : [];
  const fromQuery = query
    .split(/[,\s]+/)
    .map((n) => n.trim())
    .filter(Boolean);
  return [...new Set([...fromNames, ...fromQuery].map((n) => n.toUpperCase()))];
}

function extractLookupObjectTypes(rawObjectType: unknown, rawObjectTypes: unknown): string[] {
  const normalizeType = (type: string): string =>
    isIncludeSearchType(type) ? normalizeSearchObjectType(type) : normalizeObjectType(type);
  const types = Array.isArray(rawObjectTypes)
    ? rawObjectTypes.map((t) => normalizeType(String(t))).filter(Boolean)
    : [];
  if (typeof rawObjectType === 'string' && rawObjectType.trim()) {
    types.push(normalizeType(rawObjectType));
  }
  return [...new Set(types)];
}
