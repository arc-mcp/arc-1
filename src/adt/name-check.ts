/** SAP's own check whether a new object may have a name in a package. Nothing is created. */

import { AdtApiError, AdtError, extractExceptionType } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { getNestedArray, parseXml } from './xml-parser.js';

/** Validation resource by type; `objtype` only where one service checks several types. */
const NAME_CHECKS: Record<string, { path: string; objtype?: string }> = {
  CLAS: { path: 'oo/validation/objectname', objtype: 'CLAS/OC' },
  INTF: { path: 'oo/validation/objectname', objtype: 'INTF/OI' },
  FUGR: { path: 'functions/validation', objtype: 'FUGR/F' },
  DDLS: { path: 'ddic/ddl/validation' },
  DOMA: { path: 'ddic/domains/validation' },
  TABL: { path: 'ddic/tables/validation' },
  'TABL/DT': { path: 'ddic/tables/validation' },
};

export const hasNameCheck = (type: string): boolean => Object.hasOwn(NAME_CHECKS, type);

export interface NameCheck {
  valid: boolean;
  /** Why SAP refuses the name, or what it remarks on. */
  message?: string;
}

const text = (value: unknown): string => (value && typeof value !== 'object' ? String(value).trim() : '');

export async function checkNewObjectName(
  http: AdtHttpClient,
  safety: SafetyConfig,
  type: string,
  name: string,
  packageName: string,
): Promise<NameCheck> {
  checkOperation(safety, OperationType.Read, 'CheckObjectName');
  const check = NAME_CHECKS[type];
  if (!check) throw new AdtError(`There is no name check for ${type}.`);
  const query = new URLSearchParams({ objname: name, packagename: packageName });
  if (check.objtype) query.set('objtype', check.objtype);
  const oo = check.path.startsWith('oo/');
  if (!oo) query.set('description', name);

  let body: string;
  try {
    const response = await http.post(`/sap/bc/adt/${check.path}?${query}`, undefined, undefined, {
      Accept: `application/vnd.sap.as+xml${oo ? ';charset=UTF-8;dataname=com.sap.adt.oo.clifname.check' : ''}`,
    });
    body = response.body;
  } catch (err) {
    // Some of the services answer a refused name with 400 and an exception of one of these types.
    if (
      err instanceof AdtApiError &&
      err.statusCode === 400 &&
      ['InvalidClifName', 'InvalidObjName'].includes(extractExceptionType(err.responseBody ?? '') ?? '')
    ) {
      return { valid: false, message: AdtApiError.extractCleanMessage(err.responseBody ?? '') };
    }
    throw err;
  }
  const abap = parseXml(body).abap as Record<string, unknown> | undefined;
  const [data] = getNestedArray(abap ?? {}, 'values', 'DATA');
  const severity = text(data?.SEVERITY);
  if (text(data?.CHECK_RESULT) !== 'X' && severity !== 'OK' && severity !== 'ERROR') {
    throw new AdtError(`SAP returned no clear result for the name ${name}. Nothing was created.`);
  }
  const message = text(data?.SHORT_TEXT);
  return { valid: severity !== 'ERROR', ...(message ? { message } : {}) };
}
