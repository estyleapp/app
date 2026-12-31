// Presigned URLs for the private R2 bucket estyle-data.
// POST /create-upload-urls  → job id + PUT URLs (10 minutes)
// POST /create-download-urls → GET URLs for results/<job_id>/… (10 minutes)
// Photos are uploaded unchanged (jpeg, png, webp, up to 25 MB) so metadata survives.
// The PWA also sends short videos and the Lichtfoto zip.

import { AwsClient } from "aws4fetch";

const MAX_DATEIEN = 12;
const MAX_ERGEBNISSE = 80;
const GUELTIG_SEKUNDEN = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const GRENZEN = new Map([
  ["image/jpeg", 25 * 1024 * 1024],
  ["image/png", 25 * 1024 * 1024],
  ["image/webp", 25 * 1024 * 1024],
  ["video/mp4", 80 * 1024 * 1024],
  ["video/webm", 80 * 1024 * 1024],
  ["video/quicktime", 80 * 1024 * 1024],
  ["application/zip", 40 * 1024 * 1024],
]);

const ENDUNG = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["video/quicktime", "mov"],
  ["application/zip", "zip"],
]);

function herkunft(request, env) {
  const erlaubt = String(env.ALLOWED_ORIGIN || "https://eskyna.de")
    .split(",")
    .map((wert) => wert.trim())
    .filter(Boolean);
  const origin = request.headers.get("Origin");
  return origin && erlaubt.includes(origin) ? origin : null;
}

function json(status, daten, origin) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(JSON.stringify(daten), { status, headers });
}

function r2(env) {
  return new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });
}

function objektUrl(env, key) {
  const bucket = env.BUCKET_NAME || "estyle-data";
  const jurisdiktion = String(env.R2_JURISDICTION || "").trim();
  if (!["", "eu", "us", "fedramp"].includes(jurisdiktion)) throw new Error("Invalid R2_JURISDICTION");
  const suffix = jurisdiktion ? `.${jurisdiktion}` : "";
  const pfad = key.split("/").map(encodeURIComponent).join("/");
  return new URL(`https://${env.R2_ACCOUNT_ID}${suffix}.r2.cloudflarestorage.com/${bucket}/${pfad}`);
}

async function signiere(env, key, methode, headers) {
  const url = objektUrl(env, key);
  url.searchParams.set("X-Amz-Expires", String(GUELTIG_SEKUNDEN));
  const signed = await r2(env).sign(new Request(url, { method: methode, headers }), {
    // PUT signs Content-Type. Content-Length stays unsigned: the browser omits it on the
    // CORS preflight, and R2 then rejects that check with 403 and no Allow-Origin header.
    aws: { signQuery: true, allHeaders: methode === "PUT" },
  });
  return signed.url;
}

async function begrenzt(request, env) {
  if (!env.UPLOAD_LIMIT) return json(503, { meldung: "Die App ist gerade nicht erreichbar." }, herkunft(request, env));
  const ip = request.headers.get("CF-Connecting-IP") || "unbekannt";
  const { success } = await env.UPLOAD_LIMIT.limit({ key: ip });
  if (!success) return json(429, { meldung: "Das waren zu viele Anfragen. Bitte warte einen Moment." }, herkunft(request, env));
  return null;
}

async function liesBody(request) {
  const text = await request.text();
  if (text.length > 32_000) {
    const fehler = new Error("gross");
    fehler.status = 413;
    throw fehler;
  }
  try {
    return JSON.parse(text);
  } catch {
    const fehler = new Error("json");
    fehler.status = 400;
    throw fehler;
  }
}

function credentialsDa(env) {
  return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
}

async function uploadUrls(body, env) {
  const files = body?.files;
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_DATEIEN) {
    return { status: 400, daten: { meldung: "Bitte sende mindestens eine und höchstens 12 Aufnahmen." } };
  }
  const jobId = crypto.randomUUID();
  const uploads = [];
  for (let index = 0; index < files.length; index += 1) {
    const datei = files[index] || {};
    const typ = String(datei.content_type || "").toLowerCase();
    const grenze = GRENZEN.get(typ);
    const size = Number(datei.size);
    if (!grenze || !Number.isInteger(size) || size < 1 || size > grenze) {
      return { status: 400, daten: { meldung: "Eine Aufnahme hat ein Format oder eine Größe, die EStyle nicht annimmt." } };
    }
    const key = `inputs/${jobId}/${String(index + 1).padStart(2, "0")}.${ENDUNG.get(typ)}`;
    const url = await signiere(env, key, "PUT", { "content-type": typ });
    uploads.push({ name: key.split("/").pop(), key, url, content_type: typ, size });
  }
  return { status: 200, daten: { job_id: jobId, uploads } };
}

function ergebnisSchluessel(jobId, key) {
  if (typeof key !== "string" || key.length > 240 || key.includes("..")) return false;
  const prefix = `results/${jobId}/`;
  if (!key.startsWith(prefix)) return false;
  return /^[A-Za-z0-9._/-]+$/.test(key.slice(prefix.length));
}

async function downloadUrls(body, env) {
  const jobId = String(body?.job_id || "");
  const keys = body?.keys;
  if (!UUID.test(jobId) || !Array.isArray(keys) || keys.length < 1 || keys.length > MAX_ERGEBNISSE) {
    return { status: 400, daten: { meldung: "Diese Anfrage ist unvollständig." } };
  }
  const urls = {};
  for (const key of keys) {
    if (!ergebnisSchluessel(jobId, key) || urls[key]) {
      return { status: 400, daten: { meldung: "Diese Anfrage ist unvollständig." } };
    }
    urls[key] = await signiere(env, key, "GET");
  }
  return { status: 200, daten: { urls } };
}

export default {
  async fetch(request, env) {
    const origin = herkunft(request, env);
    if (request.method === "OPTIONS") {
      if (!origin) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          Vary: "Origin",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
        },
      });
    }
    if (request.method !== "POST") return json(405, { meldung: "Diese Anfrage kann EStyle nicht annehmen." }, origin);
    if (!origin) return json(403, { meldung: "Diese Anfrage kann EStyle nicht annehmen." }, null);

    const begrenztAntwort = await begrenzt(request, env);
    if (begrenztAntwort) return begrenztAntwort;
    if (!credentialsDa(env)) return json(503, { meldung: "Die App ist gerade nicht erreichbar." }, origin);

    const pfad = new URL(request.url).pathname.replace(/\/$/, "");
    try {
      const body = await liesBody(request);
      const ziel = pfad.endsWith("/create-upload-urls")
        ? await uploadUrls(body, env)
        : pfad.endsWith("/create-download-urls")
          ? await downloadUrls(body, env)
          : { status: 404, daten: { meldung: "Diesen Weg gibt es nicht." } };
      return json(ziel.status, ziel.daten, origin);
    } catch (fehler) {
      console.error(fehler);
      const status = fehler.status === 413 ? 413 : fehler.status === 400 ? 400 : 500;
      const meldung =
        status === 413
          ? "Die Anfrage ist zu groß."
          : status === 400
            ? "Die Anfrage ist unvollständig."
            : "Die App ist gerade nicht erreichbar.";
      return json(status, { meldung }, origin);
    }
  },
};
