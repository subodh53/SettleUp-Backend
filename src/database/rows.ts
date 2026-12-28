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
  default_currency: string;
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

export type GroupType = 'DIRECT' | 'GROUP';

export interface GroupRow {
  id: string;
  type: GroupType;
  name: string;
  currency: string;
  direct_key: string | null;
  archived_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface GroupMemberRow {
  id: string;
  group_id: string;
  user_id: string;
  joined_at: Date;
  left_at: Date | null;
}

export interface CategoryRow {
  id: string;
  key: string;
  name: string;
  created_at: Date;
}

export type ExpenseSplitType = 'EQUAL' | 'EXACT' | 'PERCENT';

export interface ExpenseRow {
  id: string;
  group_id: string;
  description: string;
  amount_cents: string;
  split_type: ExpenseSplitType;
  category_id: string;
  paid_by_user_id: string;
  spent_at: Date;
  locked_at: Date | null;
  version: number;
  created_by_user_id: string;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface ExpenseSplitRow {
  id: string;
  expense_id: string;
  user_id: string;
  position: number;
  amount_cents: string;
  percentage_bps: number | null;
}

export interface SettlementBatchRow {
  id: string;
  request_id: string;
  group_id: string;
  actor_user_id: string;
  created_at: Date;
}

export interface SettlementRow {
  id: string;
  batch_id: string;
  from_user_id: string;
  to_user_id: string;
  amount_cents: string;
  created_at: Date;
}
