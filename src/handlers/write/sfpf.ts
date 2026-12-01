import type { AdtClient } from '../../adt/client.js';
import { uploadFormLayout } from '../../adt/sfpf.js';
import { errorResult, type ToolResult, textResult } from '../shared.js';

/**
 * SAPWrite(action="update", type="SFPF", include="layout"): upload an XDP layout into a form object.
 * The caller (handleServerDrivenObjectWrite) has already checked discovery and the package allowlist.
 */
export async function writeSfpfLayout(
  client: AdtClient,
  name: string,
  args: Record<string, unknown>,
  invalidate: () => void,
): Promise<ToolResult> {
  const xdp = typeof args.source === 'string' ? args.source : '';
  if (!xdp.trim()) return errorResult('SAPWrite update for SFPF include=layout requires "source" (the XDP layout).');
  const result = await uploadFormLayout(client.http, client.safety, name, xdp);
  invalidate();
  return textResult(
    `Uploaded the layout of SFPF ${name} into its ${result.version} version (${result.bytes} bytes, read back identical). ` +
      `Activate with SAPActivate(type="SFPF", name="${name}"). SAP checks the XDP neither on upload nor on activation; ` +
      'render the form to verify it.',
  );
}
