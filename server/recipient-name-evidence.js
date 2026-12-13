import { supabaseRequest } from "./supabase.js";

export function publicFacilitatorProfile(profile) {
  return { fullName: profile.fullName, mpesaNumber: profile.mpesaNumber,
    registeredNameCheckedAt: profile.registeredNameCheckedAt || null };
}

export async function recordFacilitatorNameCheck({ userId, profile, result }, request = supabaseRequest) {
  if (!userId || !profile?.recipientRevision || result?.verified !== true || typeof result.nameMatches !== "boolean") return false;
  return (await request("/rest/v1/rpc/facilitator_record_recipient_name_check", {
    service: true, method: "POST", body: {
      p_user_id: userId, p_recipient_revision: profile.recipientRevision, p_name_matches: result.nameMatches
    }
  })) === true;
}
