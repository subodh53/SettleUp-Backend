export interface ActivityEventRow {
  id: string;
  group_id: string | null;
  actor_user_id: string;
  action: string;
  metadata: Record<string, unknown>;
  created_at: Date;
}

export type UserStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';
export type EmailTokenType = 'VERIFY' | 'INVITE';

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  status: UserStatus;
  password_hash: string | null;
  email_verified_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SessionRow {
  id: string;
  token_hash: string;
  user_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}

export interface EmailTokenRow {
  id: string;
  token_hash: string;
  user_id: string;
  type: EmailTokenType;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
}
