import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CURRENCY,
  SUPPORTED_CURRENCIES,
  isSupportedCurrency,
  resolveCurrency,
} from './currencies.js';

describe('SUPPORTED_CURRENCIES', () => {
  it('lists exactly the 25 supported codes', () => {
    expect([...SUPPORTED_CURRENCIES]).toEqual([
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
    ]);
    expect(SUPPORTED_CURRENCIES).toHaveLength(25);
  });

  it('has exactly 2 fraction digits for every listed code under Intl.NumberFormat', () => {
    for (const code of SUPPORTED_CURRENCIES) {
      const digits = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: code,
      }).resolvedOptions().maximumFractionDigits;
      expect(digits, code).toBe(2);
    }
  });
});

describe('isSupportedCurrency', () => {
  it('accepts a listed code', () => {
    expect(isSupportedCurrency('USD')).toBe(true);
    expect(isSupportedCurrency('EUR')).toBe(true);
  });

  it('accepts every listed code', () => {
    for (const code of SUPPORTED_CURRENCIES) {
      expect(isSupportedCurrency(code), code).toBe(true);
    }
  });

  it('rejects JPY (0-decimal currency, deliberately unlisted)', () => {
    expect(isSupportedCurrency('JPY')).toBe(false);
  });

  it('rejects lowercase/malformed/non-string codes', () => {
    expect(isSupportedCurrency('usd')).toBe(false);
    expect(isSupportedCurrency('')).toBe(false);
    expect(isSupportedCurrency('US')).toBe(false);
    expect(isSupportedCurrency('USDA')).toBe(false);
    expect(isSupportedCurrency(' USD')).toBe(false);
    expect(isSupportedCurrency(undefined)).toBe(false);
    expect(isSupportedCurrency(null)).toBe(false);
    expect(isSupportedCurrency(42)).toBe(false);
    expect(isSupportedCurrency({ currency: 'USD' })).toBe(false);
  });
});

describe('resolveCurrency', () => {
  it('returns the code when supported', () => {
    expect(resolveCurrency('GBP')).toBe('GBP');
    expect(resolveCurrency('EUR')).toBe('EUR');
  });

  it('falls back to EUR for missing/malformed/unlisted codes', () => {
    expect(resolveCurrency(undefined)).toBe('EUR');
    expect(resolveCurrency(null)).toBe('EUR');
    expect(resolveCurrency('')).toBe('EUR');
    expect(resolveCurrency('usd')).toBe('EUR');
    expect(resolveCurrency('JPY')).toBe('EUR');
    expect(resolveCurrency(42)).toBe('EUR');
  });

  it('uses DEFAULT_CURRENCY as the fallback', () => {
    expect(DEFAULT_CURRENCY).toBe('EUR');
    expect(resolveCurrency('XXX')).toBe(DEFAULT_CURRENCY);
  });
});
