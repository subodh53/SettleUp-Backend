import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AnalyticsRepository,
  type AnalyticsBucket,
  type AnalyticsGroupBy,
} from './analytics.repository.js';

export interface AnalyticsQuery {
  from?: string | Date;
  to?: string | Date;
  groupBy?: string;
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
  constructor(private readonly analytics: AnalyticsRepository) {}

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

    const buckets = await this.analytics.consumedSpend(callerId, {
      from,
      to,
      groupBy: validatedGroupBy,
    });

    return {
      totalCents: buckets.reduce((sum, bucket) => sum + bucket.amountCents, 0),
      buckets,
    };
  }
}
