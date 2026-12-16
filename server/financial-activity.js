// Bounded, read-only financial activity for the wedding owner.
export const validWeddingId = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
export function activityPage(query = {}) {
  const number = (value, fallback, max) => {
    if (value === undefined || value === "") return fallback;
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 0 ? Math.min(n, max) : fallback;
  };
  return { kind: query.kind === "payouts" ? "payouts" : "contributions",
    page: number(query.page, 0, 10000), size: Math.max(1, number(query.limit, 20, 50)) };
}
export function activityPath(weddingId, options) {
  const { kind, page, size } = options;
  const fields = kind === "payouts"
    ? "id,amount_minor,currency,status,requested_at,confirmed_at"
    : "id,stream_name,purchase_action,display_name,paid_amount_minor,pledged_amount_minor,currency,payment_status,created_at";
  const date = kind === "payouts" ? "requested_at" : "created_at";
  return `/rest/v1/${kind === "payouts" ? "payout_records" : "contributions"}?wedding_id=eq.${encodeURIComponent(weddingId)}&select=${fields}&order=${date}.desc,id.desc&limit=${size + 1}&offset=${page * size}`;
}
export function activityResult(rows, options) {
  return { ...options, hasMore: rows.length > options.size, entries: rows.slice(0, options.size) };
}
