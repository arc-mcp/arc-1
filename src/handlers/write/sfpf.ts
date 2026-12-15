import type { AdtClient } from '../../adt/client.js';
import { uploadFormLayout } from '../../adt/sfpf.js';
import { errorResult, type ToolResult, textResult } from '../shared.js';

/** Metadata-only creation leaves the service definition empty, which blocks activation on 816. */
export function sfpfCreateHint(name: string, source: unknown): string {
  const form = source as { generalInformation?: { dataprovider?: unknown } } | undefined;
  const provider = form?.generalInformation?.dataprovider;
  const first =
    typeof provider === 'string' && provider.trim()
      ? ''
      : 'First use SAPWrite(action="update") without include to save the AFF JSON with generalInformation.dataprovider set to the service definition. ';
  return `${first}Upload the XDP with SAPWrite(action="update", type="SFPF", name="${name}", include="layout", source=<XDP>), then use SAPActivate.`;
}

/**
 * SAPWrite(action="update", type="SFPF", include="layout"): upload an XDP layout into a form object.
 * The caller (handleServerDrivenObjectWrite) has already checked discovery and the package allowlist.
 */
export async function writeSfpfLayout(
  client: AdtClient,
  name: string,
  args: Record<string, unknown>,
  invalidate: (options: { bestEffort: boolean }) => void,
): Promise<ToolResult> {
  const xdp = typeof args.source === 'string' ? args.source : '';
  if (!xdp.trim()) return errorResult('SAPWrite update for SFPF include=layout requires "source" (the XDP layout).');
  // The upload can change SAP even when its subsequent verification fails.
  const result = await uploadFormLayout(client.http, client.safety, name, xdp).finally(() =>
    invalidate({ bestEffort: true }),
  );
  return textResult(
    `Uploaded the layout of SFPF ${name} into its ${result.version} version (${result.bytes} bytes, read back identical). ` +
      `Activate with SAPActivate(type="SFPF", name="${name}"). SAP checks the XDP neither on upload nor on activation; ` +
      'render the form to verify it.',
  );
}
