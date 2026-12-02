export const IAM_DEFINITIONS = {
  SIA1: { label: 'business catalog', operation: 'ReadBusinessCatalogDefinition', family: 'iam-catalog' },
  SIA6: { label: 'IAM app', operation: 'ReadIamAppDefinition', family: 'iam-app' },
  SIA7: {
    label: 'business catalog IAM app assignment',
    operation: 'ReadIamAssignmentDefinition',
    family: 'iam-assignment',
  },
} as const;

export function isLocalIamCreateType(type: string): type is 'SIA1' {
  return type === 'SIA1';
}

export type IamDefinitionType = keyof typeof IAM_DEFINITIONS;

export function isIamDefinitionType(type: string): type is IamDefinitionType {
  return Object.hasOwn(IAM_DEFINITIONS, type);
}

export function isIamDefinitionName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 120 && /^(?:\/[a-z0-9_]+\/)?[a-z0-9_$-]+$/i.test(name);
}
