export const IAM_DEFINITION_LABELS = {
  SIA1: 'business catalog',
  SIA6: 'IAM app',
} as const;

export type IamDefinitionType = keyof typeof IAM_DEFINITION_LABELS;

export function isIamDefinitionType(type: string): type is IamDefinitionType {
  return Object.hasOwn(IAM_DEFINITION_LABELS, type);
}

export function isIamDefinitionName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 120 && /^(?:\/[a-z0-9_]+\/)?[a-z0-9_$-]+$/i.test(name);
}
