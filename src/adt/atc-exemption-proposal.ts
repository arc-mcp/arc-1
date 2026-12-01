/** Read a proposal without starting a run or submitting an exemption. */
import { XMLValidator } from 'fast-xml-parser';
import { DataResponseBudget } from './data-result-context.js';
import { AdtApiError, AdtSafetyError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { canonicalHostRelativeAdtPath } from './path-safety.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseInstalledComponents, parseXml } from './xml-parser.js';

export const ATC_PROPOSAL_ACTION = 'atc_exemption_proposal';
export const ATC_WORKLIST_ID_PATTERN = '^[A-Za-z0-9_-]{1,80}$';
export const ATC_MARKER_PATTERN = '^[!-~]{1,512}$';

const runIdPattern = new RegExp(ATC_WORKLIST_ID_PATTERN);
const markerPattern = new RegExp(ATC_MARKER_PATTERN);
const worklistsPath = '/sap/bc/adt/atc/worklists';
const runsPath = '/sap/bc/adt/atc/runs';
const proposalPath = '/sap/bc/adt/atc/exemptions/apply';
const proposalMime = 'application/atc.xmptapp.v1+xml';
const worklistRelation = 'http://www.sap.com/abap/checks/atc/relations/results/worklistid';

type XmlRecord = Record<string, unknown>;

function rows(value: unknown): XmlRecord[] {
  return (Array.isArray(value) ? value : [value]).filter(
    (row): row is XmlRecord => row !== null && typeof row === 'object' && !Array.isArray(row),
  );
}

function xmlDocument(body: string): XmlRecord {
  if (/<!DOCTYPE/i.test(body) || XMLValidator.validate(body) !== true) {
    throw new AdtSafetyError('SAP returned malformed ATC proposal data.');
  }
  return parseXml(body);
}

function localCustomizing(xml: XmlRecord): boolean {
  const root = rows(xml.customizing);
  if (root.length !== 1) return false;
  const properties = rows(root[0]?.properties).flatMap((node) => rows(node.property));
  return Object.entries({
    ciCheckFlavour: 'true',
    isCCSTunnelEnabled: 'false',
    isTransportableExemptionTypeUsed: 'false',
  }).every(([name, value]) => {
    const matches = properties.filter((property) => property['@_name'] === name);
    return matches.length === 1 && matches[0]?.['@_value'] === value;
  });
}

function linkedWorklistId(xml: XmlRecord): string {
  const runs = rows(xml.run);
  const run = runs[0];
  const status = run?.['@_status'];
  if (runs.length !== 1 || typeof status !== 'string' || !/^(?:completed|finished)$/i.test(status.trim())) {
    throw new AdtSafetyError('SAP did not confirm a completed ATC run.');
  }
  const links = rows(run?.link).filter((link) => link['@_rel'] === worklistRelation);
  const href = links[0]?.['@_href'];
  const canonical = typeof href === 'string' ? canonicalHostRelativeAdtPath(href, `${worklistsPath}/`) : null;
  const id = canonical?.slice(worklistsPath.length + 1);
  if (links.length !== 1 || !id || !runIdPattern.test(id)) {
    throw new AdtSafetyError('SAP did not return one canonical worklist link for this run.');
  }
  return id;
}

function matchedFinding(xml: XmlRecord, worklistId: string, marker: string) {
  const roots = rows(xml.worklist);
  const root = roots[0];
  const objects = rows(root?.objects);
  if (
    roots.length !== 1 ||
    root?.['@_id'] !== worklistId ||
    root['@_objectSetIsComplete'] !== 'true' ||
    objects.length !== 1 ||
    Array.isArray(root.objects)
  ) {
    throw new AdtSafetyError('SAP did not return the complete linked ATC worklist.');
  }
  const objectRows = rows(objects[0]?.object);
  if (objectRows.some((object) => Array.isArray(object.findings))) {
    throw new AdtSafetyError('SAP returned malformed ATC finding containers.');
  }
  const matches = objectRows.flatMap((object) =>
    rows(object.findings)
      .flatMap((container) => rows(container.finding))
      .filter((finding) => finding['@_quickfixInfo'] === marker)
      .map(() => object),
  );
  const object = matches[0];
  const type = object?.['@_type'];
  const name = object?.['@_name'];
  if (
    matches.length !== 1 ||
    typeof type !== 'string' ||
    !/^[A-Z0-9/]{1,12}$/i.test(type) ||
    typeof name !== 'string' ||
    !/^[A-Z0-9_/$.-]{1,80}$/i.test(name)
  ) {
    throw new AdtSafetyError('The marker does not identify one finding in the completed ATC worklist.');
  }
  return { type, name };
}

function readProposal(xml: XmlRecord, object: { type: string; name: string }) {
  const roots = rows(xml.exemptionApply);
  const root = roots[0];
  const status = rows(root?.status);
  const proposals = rows(root?.exemptionProposal);
  if (
    roots.length !== 1 ||
    (root?.status !== undefined && (status.length !== 1 || Array.isArray(root.status))) ||
    proposals.length > 1
  ) {
    throw new AdtSafetyError('SAP returned an invalid ATC proposal envelope.');
  }
  const rawStatus = status[0]?.type;
  const sapStatus = typeof rawStatus === 'string' && /^[AEISWX]$/.test(rawStatus) ? rawStatus : null;
  if (status.length && (!sapStatus || ['A', 'E', 'X'].includes(sapStatus))) {
    return { available: false, sapStatus, object } as const;
  }
  const proposal = proposals[0];
  if (!proposal) return { available: false, sapStatus, object } as const;
  const pkg = proposal.package;
  const restrictions = rows(proposal.restriction);
  const finding = rows(restrictions[0]?.thisFinding);
  const range = rows(restrictions[0]?.rangeOfFindings);
  return {
    available: true,
    sapStatus,
    object,
    package: typeof pkg === 'string' && /^[A-Z0-9_/$.-]{1,40}$/i.test(pkg) ? pkg : null,
    restrictions: {
      thisFinding: finding.length === 1 && finding[0]?.['@_enabled'] === 'true',
      rangeOfFindings: range.length === 1 && range[0]?.['@_enabled'] === 'true',
    },
  } as const;
}

export async function readAtcExemptionProposal(
  http: AdtHttpClient,
  safety: SafetyConfig,
  runId: string,
  worklistId: string,
  marker: string,
  signal?: AbortSignal,
) {
  checkOperation(safety, OperationType.Read, 'ReadATCExemptionProposal');
  if (!runIdPattern.test(runId) || !runIdPattern.test(worklistId) || !markerPattern.test(marker)) {
    throw new AdtSafetyError('Use the worklist ID and marker returned by structured ATC.');
  }
  // Schema consumers use the patterns above without loading the HTTP transport.
  const { RequestAttemptBudget } = await import('./request-attempt-budget.js');
  const options = {
    noReplay: true,
    deadline: Date.now() + 15_000,
    responseBudget: new DataResponseBudget(2 * 1024 * 1024, 'atc-exemption-proposal', true),
    signal,
  };
  const get = async (path: string, accept: string, auditPath: string) => {
    let statusCode: number;
    try {
      // One transport send per GET prevents both automatic redirects and implicit Fetch replays.
      const response = await http.get(
        path,
        { Accept: accept },
        {
          ...options,
          auditPath,
          attemptBudget: new RequestAttemptBudget(1),
        },
      );
      if (response.statusCode === 200) return response.body;
      statusCode = response.statusCode;
    } catch (error) {
      if (!(error instanceof AdtApiError)) {
        throw new AdtSafetyError('The SAP ATC proposal read could not complete within its request limits.');
      }
      statusCode = error.statusCode;
    }
    const safe = new AdtApiError('SAP refused the ATC proposal read.', statusCode, auditPath, undefined, {
      plainText: true,
    });
    safe.diagnosticsOmitted = true;
    throw safe;
  };

  const componentsPath = '/sap/bc/adt/system/components';
  const components = parseInstalledComponents(
    await get(componentsPath, 'application/atom+xml;type=feed', componentsPath),
  );
  const bases = components.filter((row) => row.name === 'SAP_BASIS');
  if (
    bases.length !== 1 ||
    !['758', '816'].includes(bases[0]!.release) ||
    components.some((row) => row.name === 'SAP_CLOUD')
  ) {
    throw new AdtSafetyError('ATC exemption proposals are supported on single-target on-premise 758 and 816 systems.');
  }
  const customizingPath = '/sap/bc/adt/atc/customizing';
  if (!localCustomizing(xmlDocument(await get(customizingPath, 'application/xml', customizingPath)))) {
    throw new AdtSafetyError('SAP did not confirm the supported local ATC exemption configuration.');
  }
  const run = xmlDocument(await get(`${runsPath}/${runId}`, 'application/vnd.sap.atc.run.v1+xml', runsPath));
  if (linkedWorklistId(run) !== worklistId) {
    throw new AdtSafetyError('SAP linked a different worklist to the completed ATC run.');
  }
  const worklist = xmlDocument(
    await get(`${worklistsPath}/${worklistId}`, 'application/atc.worklist.v1+xml', worklistsPath),
  );
  const object = matchedFinding(worklist, worklistId, marker);
  const query = new URLSearchParams({ markerId: marker });
  return readProposal(xmlDocument(await get(`${proposalPath}?${query}`, proposalMime, proposalPath)), object);
}
