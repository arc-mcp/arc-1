import type { AdtClient } from '../../adt/client.js';
import { AdtApiError, AdtSafetyError } from '../../adt/errors.js';
import { isPinnedTransportAllowed } from '../../adt/safety.js';
import { getTransportInfo } from '../../adt/transport.js';
import { logger } from '../../server/logger.js';

/** Shared single/batch preflight. Package authorization must precede this lookup. */
export async function resolveCreateTransport(
  client: AdtClient,
  objectUrl: string,
  packageName: string,
  minimalErrors: boolean,
): Promise<{ transport?: string; error?: string }> {
  const pinned = client.safety.multiTargetWrite;
  // Only the two documented local package names can skip SAP's check on a pinned route.
  if (pinned?.enabled ? ['$TMP', '$ZLOCAL'].includes(packageName.toUpperCase()) : packageName.startsWith('$'))
    return {};
  // SAP can silently generate a request for some object types if we omit the transport.
  const inconclusive = `SAP did not confirm how package "${packageName}" records new objects. Check the package name or supply a transport allowed by both server and destination.`;
  let info: Awaited<ReturnType<typeof getTransportInfo>>;
  try {
    info = await getTransportInfo(client.http, client.safety, objectUrl, packageName, 'I');
  } catch (error) {
    if (error instanceof AdtSafetyError || (error instanceof AdtApiError && [401, 403].includes(error.statusCode))) {
      throw error;
    }
    if (pinned?.enabled) {
      const status = !minimalErrors && error instanceof AdtApiError ? ` (HTTP status ${error.statusCode})` : '';
      return { error: inconclusive + status };
    }
    // Optional on older single-target systems.
    logger.warn('SAPWrite transport preflight unavailable; continuing without auto transport', {
      package: packageName,
      ...(error instanceof AdtApiError ? { statusCode: error.statusCode } : {}),
    });
    return {};
  }
  if (pinned?.enabled) {
    // Missing RECORDING parses as false even for an empty response. Require positive CTS evidence.
    if (
      info.result !== 'S' ||
      info.operation !== 'I' ||
      info.devclass.toUpperCase() !== packageName.toUpperCase() ||
      info.lockedTransportAmbiguous
    )
      return { error: inconclusive };
    if (info.lockedTransport) {
      if (!isPinnedTransportAllowed(pinned, info.lockedTransport))
        return {
          error:
            'The CTS request returned by transport preflight is not allowed by both server and destination transport policies.',
        };
      return { transport: info.lockedTransport };
    }
    if (info.recording)
      return {
        error: `Package "${packageName}" requires a transport number for object creation. Supply a transport allowed by both server and destination.`,
      };
    // A ZLOCAL delivery unit still needs an explicit blank RECORDING flag.
    if (info.explicitNoRecording && (info.isLocal || info.deliveryUnit === 'ZLOCAL')) return {};
    return { error: inconclusive };
  }
  if (info.lockedTransport) return { transport: info.lockedTransport };
  if (info.isLocal || !info.recording) return {};
  const existing =
    !minimalErrors && info.existingTransports.length
      ? `\nExisting transports: ${info.existingTransports
          .slice(0, 10)
          .map((item) => `${item.id}: ${item.description} (${item.owner})`)
          .join(', ')}`
      : '';
  return {
    error: `Package "${packageName}" requires a transport number for object creation, but none was provided. Use SAPTransport(action="list") or SAPTransport(action="create"), then retry with transport="<transport_id>".${existing}`,
  };
}
