/** Validation bounds shared between host schemas and management panel forms. */
export const LIMITS = {
  ruleName: 100,
  ruleInstruction: 2000,
  evalTimeoutSeconds: { min: 30, max: 600 },
  maxWorkers: { min: 1, max: 16 },
  prepareCommand: 4000,
  promptMaxChars: { min: 1000, max: 1_000_000 },
  admissionContextMaxPages: { min: 1, max: 100 },
  admissionContextTimeoutMs: { min: 1, max: 90_000 },
  throughputMinTokensPerSecond: { min: 1, max: 100_000 },
  throughputMinDecodeMs: { min: 0, max: 600_000 },
  throughputConsecutiveSteps: { min: 1, max: 100 },
  throughputCooldownMinutes: { min: 0, max: 1440 },
  pricePerMillion: { min: 0, max: 100_000 },
  currencySymbol: 16,
} as const
