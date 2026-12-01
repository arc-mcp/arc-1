/** Keep only the completed runs ARC-1 observed for the current caller and target. */
import { createHash } from 'node:crypto';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { AtcRunResult } from '../adt/atc.js';
import type { ServerConfig } from '../server/types.js';

export function atcProposalBinding(config: ServerConfig, auth: AuthInfo | undefined): string | undefined {
  if (config.systemType === 'btp' || config.multiTargetEndpoints || config.targetId) return undefined;
  if (config.transport !== 'stdio' && !auth?.token) return undefined;
  const issuer = auth?.extra?.iss;
  const subject = auth?.extra?.sub;
  // The verifier emits the signed issuer and subject for OIDC. Other authenticators
  // may expose only a shared client ID or a display name, so bind to the credential.
  const caller =
    typeof issuer === 'string' && issuer && typeof subject === 'string' && subject
      ? [issuer, subject]
      : (auth?.token ?? null);
  return createHash('sha256')
    .update(JSON.stringify([config.url, config.client, config.destinationName, caller]))
    .digest('base64url');
}

export class AtcProposalRuns {
  private readonly runs = new Map<string, string>();

  remember(binding: string, runId: string, run: AtcRunResult): void {
    if (!run.complete || !run.findings.some((finding) => finding.quickfixInfo)) return;
    const key = JSON.stringify([binding, run.worklistId]);
    this.runs.delete(key);
    this.runs.set(key, runId);
    if (this.runs.size > 256) {
      this.runs.delete(this.runs.keys().next().value!);
    }
  }

  get(binding: string, worklistId: string): string | undefined {
    return this.runs.get(JSON.stringify([binding, worklistId]));
  }
}

export const atcProposalRuns = new AtcProposalRuns();
