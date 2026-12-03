import type { CloudPatientRow, CloudShareRow, Env } from "./types";

function baseHeaders(env: Env): HeadersInit {
  const headers: Record<string, string> = {
    apikey: env.SUPABASE_SECRET_KEY,
    "Content-Type": "application/json",
  };

  // Legacy service_role keys are JWTs. New sb_secret_ keys belong only in apikey.
  if (env.SUPABASE_SECRET_KEY.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${env.SUPABASE_SECRET_KEY}`;
  }

  return headers;
}

async function selectRows<T>(env: Env, path: string): Promise<T[]> {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { headers: baseHeaders(env) });
  if (!response.ok) throw new Error(`supabase_select_${response.status}`);
  return (await response.json()) as T[];
}

const BASE_PATIENT_SELECT =
  "cloud_id,display_name,is_demo,is_active,trend_data,historical_reports,last_updated";
const FULL_PATIENT_SELECT =
  `${BASE_PATIENT_SELECT},upcoming_appointments,active_medications`;

export async function getPatient(env: Env, cloudId: string): Promise<CloudPatientRow | null> {
  const filter = `cloud_id=eq.${encodeURIComponent(cloudId)}&is_active=eq.true&limit=1`;
  try {
    const rows = await selectRows<CloudPatientRow>(
      env,
      `cloud_patients?select=${FULL_PATIENT_SELECT}&${filter}`,
    );
    return rows[0] ?? null;
  } catch (error) {
    if (error instanceof Error && error.message === "supabase_select_400") {
      const rows = await selectRows<CloudPatientRow>(
        env,
        `cloud_patients?select=${BASE_PATIENT_SELECT}&${filter}`,
      );
      return rows[0] ?? null;
    }
    throw error;
  }
}

export async function getPatients(env: Env, cloudIds: string[]): Promise<CloudPatientRow[]> {
  const rows = await Promise.all(cloudIds.map((cloudId) => getPatient(env, cloudId)));
  return rows.filter((row): row is CloudPatientRow => row !== null);
}

export async function getClinicalRules(env: Env) {
  return selectRows<{ rule_key: string; rule_value: string; unit: string | null; description?: string | null }>(
    env,
    "cloud_clinical_rules?select=rule_key,rule_value,unit,description&order=rule_key.asc",
  );
}

const BASE_SHARE_SELECT = "share_id,patient_ids,birth_years,require_verification,expires_at";
const FULL_SHARE_SELECT = `${BASE_SHARE_SELECT},share_context`;

export async function getShare(env: Env, shareId: string): Promise<CloudShareRow | null> {
  const filter = `share_id=eq.${encodeURIComponent(shareId)}&limit=1`;
  try {
    const rows = await selectRows<CloudShareRow>(env, `cloud_shares?select=${FULL_SHARE_SELECT}&${filter}`);
    return rows[0] ?? null;
  } catch (error) {
    if (error instanceof Error && error.message === "supabase_select_400") {
      const rows = await selectRows<CloudShareRow>(env, `cloud_shares?select=${BASE_SHARE_SELECT}&${filter}`);
      return rows[0] ?? null;
    }
    throw error;
  }
}

export async function logAccess(env: Env, cloudId: string, displayName: string, action: string) {
  try {
    await fetch(`${env.SUPABASE_URL}/rest/v1/cloud_access_logs`, {
      method: "POST",
      headers: { ...baseHeaders(env), Prefer: "return=minimal" },
      body: JSON.stringify({ cloud_id: cloudId, display_name: displayName, action }),
    });
  } catch {
    // Audit logging must not prevent the patient from using the portal.
  }
}

export async function callPortalAuth<T>(env: Env, body: unknown, clientIp: string): Promise<T> {
  const response = await fetch(`${env.SUPABASE_URL}/functions/v1/portal-auth`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      "Content-Type": "application/json",
      "x-portal-bff-secret": env.PORTAL_BFF_SECRET,
      "x-client-ip": clientIp,
    },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || `portal_auth_${response.status}`);
  return payload;
}

export function publicPatient(row: CloudPatientRow) {
  return {
    display_name: row.display_name || "",
    is_demo: row.is_demo,
    trend_data: Array.isArray(row.trend_data) ? row.trend_data : [],
    historical_reports: Array.isArray(row.historical_reports) ? row.historical_reports : [],
    upcoming_appointments: Array.isArray(row.upcoming_appointments) ? row.upcoming_appointments : [],
    active_medications: Array.isArray(row.active_medications) ? row.active_medications : [],
    last_updated: row.last_updated,
  };
}
