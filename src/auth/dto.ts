export interface RegisterRequest {
  email: string;
  password: string;
  name: string;
  defaultCurrency?: string;
}

export interface VerifyEmailRequest {
  token: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AcceptInviteRequest {
  token: string;
  name: string;
  password: string;
  defaultCurrency?: string;
}

export interface UpdateProfileRequest {
  name?: string;
  defaultCurrency?: string;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string | null;
  status: string;
  defaultCurrency: string;
  emailVerifiedAt: string | null;
}
