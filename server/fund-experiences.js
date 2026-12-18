import { supabaseRequest, supabaseConfig } from "./supabase.js";

export const EXPERIENCE_KINDS = ["honeymoon", "challenge", "mosaic", "bouquet", "letters", "unlocks"];
export const FLOWERS = [
  { id: "rose", label: "Rose", color: "#ce7188" },
  { id: "lily", label: "Lily", color: "#e9d294" },
  { id: "lavender", label: "Lavender", color: "#a48acb" },
  { id: "daisy", label: "Daisy", color: "#f1ae63" }
];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (v, n) => String(v || "").trim().slice(0, n);
export function validateExperience(kind, input = {}, weddingId, streamId) {
  if (!EXPERIENCE_KINDS.includes(kind)) throw new Error("Choose an experience.");
  const config = {};
  if (kind === "honeymoon") {
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 8) throw new Error("Add between 1 and 8 stops.");
    config.items = input.items.map((v, i) => {
      const lat = Number(v.lat), lng = Number(v.lng), label = clean(v.label, 70);
      if (!label || v.lat == null || v.lng == null || v.lat === "" || v.lng === "" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error("Each stop needs a name and valid latitude and longitude.");
      return { id: "stop" + i, label, lat, lng, description: clean(v.description, 120) };
    });
  }
  if (kind === "challenge") {
    config.sides = [clean(input.sides?.[0], 40), clean(input.sides?.[1], 40)];
    if (!config.sides.every(Boolean)) throw new Error("Name both sides of the challenge.");
  }
  if (kind === "mosaic") {
    config.tiles = Array.isArray(input.tiles) ? input.tiles.map(p => validPath(p, weddingId, streamId)) : [];
    if (config.tiles.length !== 36 || config.tiles.some(p => !p) || new Set(config.tiles).size !== 36) throw new Error("Upload a couple photo for the mosaic.");
  }
  if (kind === "unlocks") {
    if (!Array.isArray(input.levels) || !input.levels.length || input.levels.length > 8) throw new Error("Add one to eight milestones.");
    config.levels = input.levels.map((level, i) => {
      if (!Number.isSafeInteger(level.targetMinor) || level.targetMinor < 1 || level.targetMinor > 1e12 || !clean(level.reveal,500)) throw new Error("Each milestone needs a positive target and a surprise.");
      return { id:"level"+i, targetMinor:level.targetMinor, reveal:clean(level.reveal,500), imagePath:validPath(level.imagePath,weddingId,streamId) };
    }).sort((a,b)=>a.targetMinor-b.targetMinor);
  }
  return config;
}
function validPath(path, weddingId, streamId) {
  if (!path) return null;
  const parts = String(path).split("/");
  if (parts.length !== 3 || parts[0] !== weddingId || parts[1] !== streamId || !uuid.test(parts[2].replace(/\.webp$/, "")) || !parts[2].endsWith(".webp")) throw new Error("Invalid photo reference.");
  return path;
}
export function validateExperienceChoice(kind, config, choice, letter) {
  if (kind === "honeymoon" && !config.items?.some(v => v.id === choice)) throw new Error("Choose a honeymoon stop.");
  if (kind === "challenge" && !["0", "1"].includes(choice)) throw new Error("Choose a side.");
  if (kind === "bouquet" && !FLOWERS.some(f => f.id === choice)) throw new Error("Choose a flower.");
  if (kind === "letters" && (!String(letter || "").trim() || String(letter).trim().length > 1000)) throw new Error("Write a letter of up to 1,000 characters.");
  return { choice: ["honeymoon","challenge","bouquet"].includes(kind) ? choice : "", letter: kind === "letters" ? String(letter).trim() : null };
}
export async function signReveal(path) {
  if (!path) return null;
  const { url, apiKey } = supabaseConfig({ service: true });
  const r = await fetch(url + "/storage/v1/object/sign/fundraising-reveals/" + path, {
    method: "POST", headers: { apikey: apiKey, Authorization: "Bearer " + apiKey, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 3600 })
  });
  if (!r.ok) return null;
  const data = await r.json();
  return data.signedURL ? url + "/storage/v1" + data.signedURL : null;
}
export async function signTiles(paths) {
  if (!paths.length) return [];
  const { url, apiKey } = supabaseConfig({ service: true });
  const r = await fetch(url + "/storage/v1/object/sign/fundraising-reveals", {
    method: "POST", headers: { apikey: apiKey, Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 3600, paths })
  });
  if (!r.ok) return paths.map(() => null);
  const rows = await r.json();
  const byPath = new Map(rows.map(x => [x.path, x.signedURL ? url + "/storage/v1" + x.signedURL : null]));
  return paths.map(p => byPath.get(p) || null);
}
export async function uploadReveal(weddingId, streamId, image) {
  if (!Buffer.isBuffer(image) || image.length < 12 || image.length > 1500000 || image.toString("ascii",0,4) !== "RIFF" || image.toString("ascii",8,12) !== "WEBP") throw new Error("Choose a WebP photo under 1.5 MB.");
  const { randomUUID } = await import("node:crypto");
  const path = weddingId + "/" + streamId + "/" + randomUUID() + ".webp";
  const { url, apiKey } = supabaseConfig({ service: true });
  const r = await fetch(url + "/storage/v1/object/fundraising-reveals/" + path, {
    method: "POST", headers: { apikey: apiKey, Authorization: "Bearer " + apiKey, "Content-Type": "image/webp" }, body: image
  });
  if (!r.ok) throw new Error("The photo could not be saved.");
  return path;
}
export async function publicExperiences(weddingId) {
  const [rows, totals] = await Promise.all([
    supabaseRequest("/rest/v1/fundraising_experiences?select=stream_id,kind,config&fundraising_streams!inner(wedding_id,enabled)&fundraising_streams.wedding_id=eq." + weddingId + "&fundraising_streams.enabled=eq.true", { service: true }),
    supabaseRequest("/rest/v1/rpc/fundraising_experience_totals", { service: true, method: "POST", body: { p_wedding_id: weddingId } })
  ]);
  return Object.fromEntries(await Promise.all((rows || []).map(async row => {
    const entries = (totals || []).filter(t => t.stream_id === row.stream_id);
    const gifts = entries.reduce((a,t) => a + Number(t.gifts),0);
    const amount = entries.reduce((a,t) => a + Number(t.amount_minor),0);
    const config = row.config || {};
    const safe = {};
    if (row.kind === "honeymoon") safe.items = config.items;
    if (row.kind === "challenge") safe.sides = config.sides;
    if (row.kind === "bouquet") safe.flowers = FLOWERS;
    if (row.kind === "mosaic") {
      const paths = (config.tiles || []).slice(0, Math.min(36, gifts));
      safe.tiles = await signTiles(paths);
      safe.totalTiles = 36;
    }
    if (row.kind === "unlocks") {
      safe.levels = await Promise.all((config.levels || []).map(async level => {
        const unlocked = amount >= level.targetMinor;
        return { targetMinor:level.targetMinor, unlocked, ...(unlocked ? {reveal:level.reveal,imageUrl:await signReveal(level.imagePath)} : {}) };
      }));
    }
    return [row.stream_id, { kind: row.kind, config: safe, gifts, amount, choices: entries.map(t => ({ id: t.choice, gifts: Number(t.gifts), amount: Number(t.amount_minor) })) }];
  })));
}
