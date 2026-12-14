import type { GeneratedInfrastructure } from '../types';

export class GenerationParseError extends Error {
  constructor(message: string, readonly rawContent: string) {
    super(message);
    this.name = 'GenerationParseError';
  }
}

const DEFAULT_MESSAGE = 'Infrastructure configuration generated.';

// Alternate key names the model sometimes uses, in order of preference.
const SST_CONFIG_KEYS = ['sstConfig', 'sst_config', 'config', 'infrastructure', 'sst', 'sstconfig'];
const SUGGESTED_CHANGES_KEYS = ['suggestedChanges', 'suggested_changes', 'implementationGuide', 'implementation_guide', 'guide'];

// Turns the model's JSON answer into the shape the frontend renders.
// Throws GenerationParseError when there is no usable config in it.
export function parseGenerationResponse(content: string): GeneratedInfrastructure {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new GenerationParseError(`Response is not valid JSON: ${(error as Error).message}`, content);
  }
  if (!isRecord(parsed)) {
    throw new GenerationParseError('Response JSON is not an object', content);
  }

  const sstConfig = firstString(parsed, SST_CONFIG_KEYS);
  if (!sstConfig) {
    throw new GenerationParseError(`Missing sstConfig in response. Got keys: ${Object.keys(parsed).join(', ')}`, content);
  }

  return {
    message: firstString(parsed, ['message']) || DEFAULT_MESSAGE,
    sstConfig,
    suggestedChanges: firstString(parsed, SUGGESTED_CHANGES_KEYS) ?? '',
    requiredPackages: {
      dependencies: stringArray(parsed.requiredDependencies),
      devDependencies: stringArray(parsed.requiredDevDependencies),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstString(source: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
