import { BadRequestException, Injectable } from '@nestjs/common';
import { UsersRepository } from '../auth/users.repository.js';

export interface UserSearchResult {
  id: string;
  name: string | null;
  email: string;
  status: string;
}

@Injectable()
export class UsersService {
  constructor(private readonly users: UsersRepository) {}

  async search(callerId: string, query: string): Promise<UserSearchResult[]> {
    const trimmed = typeof query === 'string' ? query.trim() : '';
    if (!trimmed) {
      throw new BadRequestException('A search query is required');
    }
    if (!trimmed.includes('@') && trimmed.length < 2) {
      throw new BadRequestException(
        'Enter at least 2 characters or a full email address',
      );
    }

    const rows = await this.users.search(trimmed, callerId);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      status: row.status,
    }));
  }
}
