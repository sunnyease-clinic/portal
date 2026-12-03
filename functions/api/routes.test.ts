import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestGet as dashboard } from "./dashboard";
import { onRequestPost as login } from "./login";
import { onRequestPost as changePassword } from "./password";
import { onRequestGet as shareDashboard } from "./share/dashboard";
import { onRequestPost as verifyShare } from "./share/verify";
import { signSession } from "../_lib/session";
import type { Env } from "../_lib/types";

const env: Env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_example-only",
  SUPABASE_ANON_KEY: "sb_publishable_example-only",
  PORTAL_SESSION_SECRET: "session-secret-at-least-32-characters-long",
  PORTAL_BFF_SECRET: "bff-secret-at-least-32-characters-long",
  TURNSTILE_SECRET_KEY: "turnstile-test-secret",
  PORTAL_SESSION_TTL_SECONDS: "3600",
};

function contextFor<T extends PagesFunction<Env>>(handler: T, body: unknown, url = "https://portal.example/api") {
  const pending: Promise<unknown>[] = [];
  const context = {
    request: new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10" },
      body: JSON.stringify(body),
    }),
    env,
    params: {},
    data: {},
    functionPath: "",
    next: () => Promise.resolve(new Response()),
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    passThroughOnException: () => undefined,
  } as unknown as Parameters<T>[0];
  return { context, pending, handler };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("patient-facing API routes", () => {
  it("logs in through the BFF without sending a publishable key as a bearer JWT", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("challenges.cloudflare.com/turnstile")) return Response.json({ success: true });
      if (url.endsWith("/functions/v1/portal-auth")) {
        expect(new Headers(init?.headers).get("apikey")).toBe(env.SUPABASE_ANON_KEY);
        expect(new Headers(init?.headers).has("Authorization")).toBe(false);
        return Response.json({ cloudId: "a".repeat(64), displayName: "測試病人" });
      }
      if (url.endsWith("/rest/v1/cloud_access_logs")) return new Response(null, { status: 201 });
      throw new Error(`unexpected_fetch:${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { context, pending } = contextFor(login, { nationalId: "A123456789", password: "1234", turnstileToken: "test-token" });
    const response = await login(context);
    await Promise.all(pending);

    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toContain("portal_session=");
    expect(response.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(response.headers.get("Set-Cookie")).toContain("SameSite=Strict");
  });

  it("maps the public demo alias without relaxing patient identifier validation", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("challenges.cloudflare.com/turnstile")) return Response.json({ success: true });
      if (url.endsWith("/functions/v1/portal-auth")) {
        expect(JSON.parse(String(init?.body))).toMatchObject({ nationalId: "DEMO000001", password: "demo" });
        return Response.json({ cloudId: "d".repeat(64), displayName: "示範病友" });
      }
      if (url.endsWith("/rest/v1/cloud_access_logs")) return new Response(null, { status: 201 });
      throw new Error(`unexpected_fetch:${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { context, pending } = contextFor(login, { nationalId: "demo", password: "demo", turnstileToken: "test-token" });
    const response = await login(context);
    await Promise.all(pending);

    expect(response.status).toBe(200);
  });

  it("reports an unavailable Supabase service without blaming the credentials", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("challenges.cloudflare.com/turnstile")) return Response.json({ success: true });
      if (url.endsWith("/functions/v1/portal-auth")) {
        return Response.json({ error: "project_paused" }, { status: 540 });
      }
      throw new Error(`unexpected_fetch:${url}`);
    }));

    const { context } = contextFor(login, { nationalId: "A123456789", password: "1234", turnstileToken: "test-token" });
    const response = await login(context);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "系統服務正在連線，請稍候一至兩分鐘再試。" });
  });

  it("rejects password changes for the demo account before calling portal-auth", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/cloud_patients?")) {
        expect(url).toContain("is_active=eq.true");
        return Response.json([{
          cloud_id: "d".repeat(64), display_name: "示範病友", is_demo: true, is_active: true,
          trend_data: [], historical_reports: [], last_updated: null,
        }]);
      }
      throw new Error(`unexpected_fetch:${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const token = await signSession({ scope: "patient", cloudId: "d".repeat(64) }, env.PORTAL_SESSION_SECRET, 3600);
    const { context } = contextFor(changePassword, { currentPassword: "demo", newPassword: "changed" });
    Object.assign(context, {
      request: new Request(context.request, { headers: { ...Object.fromEntries(context.request.headers), Cookie: `portal_session=${token}` } }),
    });
    const response = await changePassword(context);
    expect(response.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("opens an unverified share directly and caps the cookie at the share expiry", async () => {
    const expiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/cloud_shares?")) {
        return Response.json([{
          share_id: "12345678-1234-1234-1234-123456789abc",
          patient_ids: ["a".repeat(64)],
          birth_years: [1954],
          require_verification: false,
          expires_at: expiry,
        }]);
      }
      if (url.endsWith("/rest/v1/cloud_access_logs")) return new Response(null, { status: 201 });
      throw new Error(`unexpected_fetch:${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { context, pending } = contextFor(verifyShare, {
      shareId: "12345678-1234-1234-1234-123456789abc",
      birthYear: "",
    });
    const response = await verifyShare(context);
    await Promise.all(pending);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get("Set-Cookie")).toContain("portal_share=");
    const maxAge = Number(response.headers.get("Set-Cookie")?.match(/Max-Age=(\d+)/)?.[1]);
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(1800);
  });

  it("asks for a birth year without issuing a share cookie when verification is required", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([{
      share_id: "12345678-1234-1234-1234-123456789abc",
      patient_ids: ["a".repeat(64)],
      birth_years: [1954],
      require_verification: true,
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }])));

    const { context } = contextFor(verifyShare, {
      shareId: "12345678-1234-1234-1234-123456789abc",
      birthYear: "",
    });
    const response = await verifyShare(context);

    expect(await response.json()).toEqual({ ok: false, verificationRequired: true });
    expect(response.headers.has("Set-Cookie")).toBe(false);
  });

  it("rejects expired shares", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([{
      share_id: "12345678-1234-1234-1234-123456789abc",
      patient_ids: ["a".repeat(64)],
      birth_years: [1954],
      require_verification: false,
      expires_at: new Date(Date.now() - 1000).toISOString(),
    }])));

    const { context } = contextFor(verifyShare, {
      shareId: "12345678-1234-1234-1234-123456789abc",
      birthYear: "",
    });
    const response = await verifyShare(context);
    expect(response.status).toBe(404);
    expect(response.headers.has("Set-Cookie")).toBe(false);
  });

  it("falls back to base patient columns on HTTP 400 and still passes active filter + rules description", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/cloud_patients?") && url.includes("upcoming_appointments")) {
        expect(url).toContain("is_active=eq.true");
        return new Response("column does not exist", { status: 400 });
      }
      if (url.includes("/rest/v1/cloud_patients?")) {
        expect(url).toContain("is_active=eq.true");
        return Response.json([{
          cloud_id: "a".repeat(64),
          display_name: "測試病友",
          is_demo: false,
          is_active: true,
          trend_data: [],
          historical_reports: [{ report_month: "2026-11", final_output: "報告內容" }],
          last_updated: "2026-11-25T12:00:00+08:00",
        }]);
      }
      if (url.includes("/rest/v1/cloud_clinical_rules?")) {
        expect(url).toContain("description");
        return Response.json([
          { rule_key: "ferritin_target", rule_value: "200-800", unit: "ng/mL", description: "體內的鐵質倉庫" },
        ]);
      }
      throw new Error(`unexpected_fetch:${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const token = await signSession({ scope: "patient", cloudId: "a".repeat(64) }, env.PORTAL_SESSION_SECRET, 3600);
    const context = {
      request: new Request("https://portal.example/api/dashboard", {
        method: "GET",
        headers: { Cookie: `portal_session=${token}` },
      }),
      env,
      params: {},
      data: {},
      functionPath: "",
      next: () => Promise.resolve(new Response()),
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as Parameters<typeof dashboard>[0];

    const response = await dashboard(context);
    expect(response.status).toBe(200);
    const body = await response.json() as {
      patient: { upcoming_appointments: unknown[]; active_medications: unknown[] };
      rules: Array<{ description?: string | null }>;
    };
    expect(body.patient.upcoming_appointments).toEqual([]);
    expect(body.patient.active_medications).toEqual([]);
    expect(body.rules[0].description).toBe("體內的鐵質倉庫");
  });

  it("returns share_summary and strips upcoming_appointments in share/dashboard", async () => {
    const cloudId = "a".repeat(64);
    const expiry = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/cloud_shares?")) {
        return Response.json([{
          share_id: "12345678-1234-1234-1234-123456789abc",
          patient_ids: [cloudId],
          birth_years: [1965],
          require_verification: true,
          expires_at: expiry,
          share_context: {
            note: "請評估降壓藥調整",
            patients: {
              [cloudId]: {
                dry_weight_history: [
                  { date: "2026-07-03", dry_weight: 61.5 },
                  { date: "2026-11-18", dry_weight: 60.0 },
                ],
                active_problems: ["ESRD on regular HD", "Hypertension"],
              },
            },
          },
        }]);
      }
      if (url.includes("/rest/v1/cloud_patients?")) {
        return Response.json([{
          cloud_id: cloudId,
          display_name: "王先生",
          is_demo: false,
          is_active: true,
          trend_data: [],
          historical_reports: [{ report_month: "2026-11", final_output: "衛教內容" }],
          upcoming_appointments: [{ appt_date: "2026-12-10", hospital_name: "某醫院" }],
          active_medications: [{ drug_name: "Amlodipine", frequency: "QD" }],
          last_updated: "2026-12-03T00:00:00+08:00",
        }]);
      }
      if (url.includes("/rest/v1/cloud_clinical_rules?")) {
        return Response.json([]);
      }
      throw new Error(`unexpected_fetch:${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const token = await signSession(
      { scope: "share", shareId: "12345678-1234-1234-1234-123456789abc" },
      env.PORTAL_SESSION_SECRET,
      3600,
    );
    const context = {
      request: new Request("https://portal.example/api/share/dashboard", {
        method: "GET",
        headers: { Cookie: `portal_share=${token}` },
      }),
      env,
      params: {},
      data: {},
      functionPath: "",
      next: () => Promise.resolve(new Response()),
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as Parameters<typeof shareDashboard>[0];

    const response = await shareDashboard(context);
    expect(response.status).toBe(200);
    const body = await response.json() as {
      patients: Array<{
        upcoming_appointments: unknown[];
        active_medications: unknown[];
        share_summary?: {
          note: string;
          dry_weight_history: Array<{ date: string; dry_weight: number }>;
          active_problems: string[];
        };
      }>;
    };
    expect(body.patients).toHaveLength(1);
    expect(body.patients[0].upcoming_appointments).toEqual([]);
    expect(body.patients[0].active_medications).toHaveLength(1);
    expect(body.patients[0].share_summary).toEqual({
      note: "請評估降壓藥調整",
      dry_weight_history: [
        { date: "2026-07-03", dry_weight: 61.5 },
        { date: "2026-11-18", dry_weight: 60.0 },
      ],
      active_problems: ["ESRD on regular HD", "Hypertension"],
    });
  });

  it("falls back to base cloud_shares columns on HTTP 400 when share_context is missing", async () => {
    const cloudId = "a".repeat(64);
    const expiry = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/cloud_shares?") && url.includes("share_context")) {
        return new Response("column share_context does not exist", { status: 400 });
      }
      if (url.includes("/rest/v1/cloud_shares?")) {
        return Response.json([{
          share_id: "12345678-1234-1234-1234-123456789abc",
          patient_ids: [cloudId],
          birth_years: [1965],
          require_verification: true,
          expires_at: expiry,
        }]);
      }
      if (url.includes("/rest/v1/cloud_patients?")) {
        return Response.json([{
          cloud_id: cloudId,
          display_name: "王先生",
          is_demo: false,
          is_active: true,
          trend_data: [],
          historical_reports: [],
          last_updated: "2026-12-03T00:00:00+08:00",
        }]);
      }
      if (url.includes("/rest/v1/cloud_clinical_rules?")) {
        return Response.json([]);
      }
      throw new Error(`unexpected_fetch:${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const token = await signSession(
      { scope: "share", shareId: "12345678-1234-1234-1234-123456789abc" },
      env.PORTAL_SESSION_SECRET,
      3600,
    );
    const context = {
      request: new Request("https://portal.example/api/share/dashboard", {
        method: "GET",
        headers: { Cookie: `portal_share=${token}` },
      }),
      env,
      params: {},
      data: {},
      functionPath: "",
      next: () => Promise.resolve(new Response()),
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as Parameters<typeof shareDashboard>[0];

    const response = await shareDashboard(context);
    expect(response.status).toBe(200);
    const body = await response.json() as {
      patients: Array<{ share_summary?: { note: string; dry_weight_history: unknown[]; active_problems: unknown[] } }>;
    };
    expect(body.patients[0].share_summary).toEqual({
      note: "",
      dry_weight_history: [],
      active_problems: [],
    });
  });
});
