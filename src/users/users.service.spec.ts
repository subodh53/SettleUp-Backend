import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsersRepository } from '../auth/users.repository.js';
import { UsersService } from './users.service.js';

function setup() {
  const users = { search: vi.fn() } as unknown as UsersRepository;
  return { users, service: new UsersService(users) };
}

describe('UsersService.search', () => {
  it('rejects a one-character non-email query', async () => {
    const { users, service } = setup();

    await expect(service.search('user-1', 'a')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(users.search).not.toHaveBeenCalled();
  });

  it('rejects an empty query', async () => {
    const { service } = setup();

    await expect(service.search('user-1', '  ')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('accepts an exact email shorter than two characters of local part', async () => {
    const { users, service } = setup();
    (users.search as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'user-2', name: 'Ana', email: 'a@example.com', status: 'ACTIVE' },
    ]);

    await expect(service.search('user-1', 'a@example.com')).resolves.toEqual([
      { id: 'user-2', name: 'Ana', email: 'a@example.com', status: 'ACTIVE' },
    ]);
    expect(users.search).toHaveBeenCalledWith('a@example.com', 'user-1');
  });

  it('maps repository rows to public fields only', async () => {
    const { users, service } = setup();
    (users.search as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: 'user-2',
        name: null,
        email: 'ben@example.com',
        status: 'INVITED',
        email_verified_at: null,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);

    await expect(service.search('user-1', 'ben')).resolves.toEqual([
      { id: 'user-2', name: null, email: 'ben@example.com', status: 'INVITED' },
    ]);
  });
});
