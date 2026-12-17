export const DEFAULT_CURRENCY = 'EUR' as const;

export const SUPPORTED_CURRENCIES = [
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'RON',
  'CAD',
  'AUD',
  'NZD',
  'INR',
  'BRL',
  'MXN',
  'ZAR',
  'AED',
  'SGD',
  'HKD',
  'TRY',
  'THB',
  'MYR',
  'PHP',
  'SAR',
] as const;

export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

const SUPPORTED_CURRENCY_SET: ReadonlySet<string> = new Set(
  SUPPORTED_CURRENCIES,
);

export function isSupportedCurrency(code: unknown): boolean {
  return typeof code === 'string' && SUPPORTED_CURRENCY_SET.has(code);
}

export function resolveCurrency(code: unknown): string {
  return isSupportedCurrency(code) ? (code as string) : DEFAULT_CURRENCY;
}
