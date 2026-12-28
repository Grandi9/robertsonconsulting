// Lead relay: the website form posts here, and this forwards the entry to the
// company's Microsoft Form, whose responses sync to an Excel file in SharePoint.
// Browsers can't post to Microsoft Forms directly (no CORS), so this sits between.

import { handleTrack, handleStats, visitorId } from "./analytics.js";

const FORM_RESPONSES_URL =
  "https://forms.cloud.microsoft/formapi/api/297bfaac-5106-4674-b8d7-31e775a6dfdc" +
  "/groups/04267d49-e743-4d4b-8c9a-1dc1bb05574c" +
  "/forms('rPp7KQZRdEa41zHndabf3El9JgRD50tNjJodwbsFV0xUOElJQ0NFNUlWVTAwWElJM0hUSzVFRlc2SyQlQCN0PWcu')/responses";

const QUESTION_IDS = {
  name: "rcdd782ad9b064ce98acd4a17ee921298",
  company: "r4f3483f237f54ad593ee9be3552862a6",
  email: "rb03122aa917b4cb688ff32926726582a",
  message: "r0ae97d4b3b5e4430b30fe84d28ef232a",
};

const ALLOWED_ORIGINS = [
  "https://robertsonconsulting.ai",
  "https://www.robertsonconsulting.ai",
  "http://localhost:4173",
];

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function reply(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors(origin) },
  });
}

const clean = (v, max) => String(v ?? "").trim().slice(0, max);

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    // Visitor analytics (see analytics.js): /t records, /stats shows the report.
    if (pathname === "/t") return handleTrack(request, env, ctx, ALLOWED_ORIGINS);
    if (pathname === "/stats" || pathname === "/stats.csv") return handleStats(request, env);
    return handleLead(request, env);
  },
};

async function handleLead(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (request.method !== "POST") return reply(405, { ok: false }, origin);
  if (!ALLOWED_ORIGINS.includes(origin)) return reply(403, { ok: false }, origin);

  let data;
  try {
    data = JSON.parse(await request.text());
  } catch {
    return reply(400, { ok: false, error: "bad_request" }, origin);
  }

  // Hidden field real visitors never see; bots fill it in. Pretend success.
  if (clean(data.website, 200)) return reply(200, { ok: true }, origin);

  const name = clean(data.name, 200);
  const company = clean(data.company, 200);
  const email = clean(data.email, 200);
  let message = clean(data.message, 4000);
  const page = clean(data.page, 300);
  if (!name || !company || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return reply(400, { ok: false, error: "missing_fields" }, origin);
  }
  // Same anonymous ID the stats page shows, so a lead can be matched to their visit.
  const now = new Date().toISOString();
  const vid = (await visitorId(env, request.headers.get("CF-Connecting-IP") || "",
                               request.headers.get("User-Agent") || "", now.slice(0, 10))).slice(0, 6);
  const meta = [page && `Sent from ${page}`, `visitor ${vid}`].filter(Boolean).join(" · ");
  message = `${message}${message ? "\n\n" : ""}(${meta})`;

  const answers = Object.entries({ name, company, email, message })
    .filter(([, v]) => v)
    .map(([k, v]) => ({ questionId: QUESTION_IDS[k], answer1: v }));

  const res = await fetch(FORM_RESPONSES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ startDate: now, submitDate: now, answers: JSON.stringify(answers) }),
  });

  if (!res.ok) return reply(502, { ok: false, error: "save_failed" }, origin);
  return reply(200, { ok: true }, origin);
}
