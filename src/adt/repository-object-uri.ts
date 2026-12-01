type RepositoryObjectUri = { name: string; hasSuffix: boolean } & (
  | { kind: 'function-group-include' | 'function-module'; group: string }
  | { kind: 'standalone-include' }
);

const ADT_URI_PREFIX = /^(?:https?:\/\/[^/?#]+)?\/sap\/bc\/adt\//i;
const GROUPED_OBJECT = /^functions\/groups\/([^/?#]+)\/(includes|fmodules)\/([^/?#]+)/i;
const STANDALONE_INCLUDE = /^programs\/includes\/([^/?#]+)/i;

/** Read the object identity in an ADT search URI. Callers decide which URI forms they trust. */
export function readRepositoryObjectUri(uri: string): RepositoryObjectUri | null {
  const prefix = ADT_URI_PREFIX.exec(uri);
  if (!prefix) return null;
  const path = uri.slice(prefix[0].length);
  const grouped = GROUPED_OBJECT.exec(path);
  try {
    if (grouped) {
      const [objectPath, group, collection, name] = grouped;
      return {
        kind: collection.toLowerCase() === 'includes' ? 'function-group-include' : 'function-module',
        group: decodeURIComponent(group).toUpperCase(),
        name: decodeURIComponent(name).toUpperCase(),
        hasSuffix: path.length !== objectPath.length,
      };
    }
    const standalone = STANDALONE_INCLUDE.exec(path);
    if (!standalone) return null;
    return {
      kind: 'standalone-include',
      name: decodeURIComponent(standalone[1]).toUpperCase(),
      hasSuffix: path.length !== standalone[0].length,
    };
  } catch {
    return null; // Malformed percent encoding in an object name.
  }
}
