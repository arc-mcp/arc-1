export const IAM_DEFINITIONS = {
  SIA1: { label: 'business catalog', operation: 'ReadBusinessCatalogDefinition', family: 'iam-catalog' },
  SIA6: { label: 'IAM app', operation: 'ReadIamAppDefinition', family: 'iam-app' },
  SIA7: {
    label: 'business catalog IAM app assignment',
    operation: 'ReadIamAssignmentDefinition',
    family: 'iam-assignment',
  },
} as const;

export const LOCAL_IAM_CREATE_TYPES = ['SIA1', 'SIA6', 'SIA7'] as const;
export type LocalIamCreateType = (typeof LOCAL_IAM_CREATE_TYPES)[number];

export function isLocalIamCreateType(type: string): type is LocalIamCreateType {
  return LOCAL_IAM_CREATE_TYPES.some((candidate) => candidate === type);
}

export type IamDefinitionType = keyof typeof IAM_DEFINITIONS;

export function isIamDefinitionType(type: string): type is IamDefinitionType {
  return Object.hasOwn(IAM_DEFINITIONS, type);
}

export function isIamDefinitionName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 120 && /^(?:\/[a-z0-9_]+\/)?[a-z0-9_$-]+$/i.test(name);
}

export function isIamCustomerName(name: unknown, limit: number): name is string {
  return typeof name === 'string' && name.length <= limit && /^(?:[ZY][A-Z0-9_]*|\/[A-Z0-9_]+\/[A-Z0-9_]+)$/.test(name);
}
