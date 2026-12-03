export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string;
  SUPABASE_ANON_KEY: string;
  PORTAL_SESSION_SECRET: string;
  PORTAL_BFF_SECRET: string;
  TURNSTILE_SECRET_KEY?: string;
  PORTAL_SESSION_TTL_SECONDS?: string;
}

export type PatientSession = {
  scope: "patient";
  cloudId: string;
  iat: number;
  exp: number;
  jti: string;
};

export type ShareSession = {
  scope: "share";
  shareId: string;
  iat: number;
  exp: number;
  jti: string;
};

export type PortalSession = PatientSession | ShareSession;

export type CloudPatientRow = {
  cloud_id: string;
  display_name: string | null;
  is_demo: boolean;
  is_active: boolean;
  trend_data: unknown[] | null;
  historical_reports: unknown[] | null;
  upcoming_appointments?: unknown[] | null;
  active_medications?: unknown[] | null;
  last_updated: string | null;
};

export type DryWeightEntry = {
  date: string;
  dry_weight: number;
};

export type SharePatientContext = {
  dry_weight_history?: DryWeightEntry[];
  active_problems?: string[];
};

export type ShareContext = {
  note?: string;
  patients?: Record<string, SharePatientContext>;
};

export type CloudShareRow = {
  share_id: string;
  patient_ids: string[];
  birth_years: number[];
  require_verification: boolean | null;
  expires_at: string;
  share_context?: ShareContext | null;
};
