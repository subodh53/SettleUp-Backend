import { BadRequestException, Injectable } from '@nestjs/common';
import { UsersRepository } from '../auth/users.repository.js';
import { resolveCurrency } from '../currency/currencies.js';
import {
  AnalyticsRepository,
  type AnalyticsBucket,
  type AnalyticsGroupBy,
} from './analytics.repository.js';

export interface AnalyticsQuery {
  from?: string | Date;
  to?: string | Date;
  groupBy?: string;
  currency?: string;
}

export interface AnalyticsResponse {
  totalCents: number;
  buckets: AnalyticsBucket[];
}

function parseDate(value: string | Date, field: 'from' | 'to'): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`Invalid ${field} date`);
  }
  return date;
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly analytics: AnalyticsRepository,
    private readonly users: UsersRepository,
  ) {}

  async getMine(callerId: string, query: AnalyticsQuery = {}): Promise<AnalyticsResponse> {
    const groupBy = query.groupBy ?? 'category';
    if (groupBy !== 'category' && groupBy !== 'month') {
      throw new BadRequestException("groupBy must be 'category' or 'month'");
    }
    const validatedGroupBy: AnalyticsGroupBy = groupBy;

    const from = query.from === undefined ? undefined : parseDate(query.from, 'from');
    const to = query.to === undefined ? undefined : parseDate(query.to, 'to');

    if (from && to && from > to) {
      throw new BadRequestException('from must not be after to');
    }

    // Omitted currency defaults to the caller's profile currency; a supplied
    // value is resolved via resolveCurrency, so an unsupported code falls
    // back to EUR rather than being rejected.
    const currency =
      query.currency === undefined
        ? resolveCurrency((await this.users.findById(callerId))?.default_currency)
        : resolveCurrency(query.currency);

    const buckets = await this.analytics.consumedSpend(callerId, {
      from,
      to,
      groupBy: validatedGroupBy,
      currency,
    });

    return {
      totalCents: buckets.reduce((sum, bucket) => sum + bucket.amountCents, 0),
      buckets,
    };
  }
}
