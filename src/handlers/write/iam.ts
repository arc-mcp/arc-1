import type { AdtClient } from '../../adt/client.js';
import type { LocalIamCreateType } from '../../adt/iam-definition-type.js';
import { createLocalIamObject } from '../../adt/iam-local-create.js';
import type { CachingLayer } from '../../cache/caching-layer.js';
import { type CacheSecurityContext, invalidateInactiveList } from '../cache-security.js';
import { errorResult, textResult } from '../shared.js';

export async function writeLocalIamObject(
  client: AdtClient,
  type: LocalIamCreateType,
  name: string,
  args: Record<string, unknown>,
  cachingLayer: CachingLayer | undefined,
  cacheSecurity: CacheSecurityContext,
) {
  const action = args.action;
  if (action !== 'create') return errorResult(`${type} supports single-object create only.`);
  const supported = new Set(['type', 'name', 'action', 'package', type === 'SIA7' ? 'source' : 'description']);
  const extra = Object.keys(args).find((key) => args[key] !== undefined && !supported.has(key));
  if (extra) return errorResult(`${type} create does not support ${extra}.`);
  try {
    const result = await createLocalIamObject(
      client,
      type,
      name,
      String(args.package ?? ''),
      String(args.description ?? ''),
      args.source,
    );
    return textResult(JSON.stringify(result));
  } finally {
    cachingLayer?.invalidate(type, name, 'all');
    invalidateInactiveList(cachingLayer, client, cacheSecurity);
  }
}
