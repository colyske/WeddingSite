export function referralError(error) {
  const lookupCode = error?.recipientLookupCode;
  if (error?.name === "RecipientLookupError") {
    if (lookupCode === "invalid_number") return [400, "Enter a valid Kenyan M-Pesa number."];
    if (["provider_not_confirmed", "name_missing"].includes(lookupCode)) {
      return [422, "Safaricom did not confirm a registered name. Your details are saved, but the recipient is not verified."];
    }
    return [503, "Your details are saved, but Safaricom name verification is currently unavailable. The recipient is not verified."];
  }
  const message = String(error?.message || "");
  if (/REFERRAL_CONFLICT:/.test(message)) return [409, message.split("REFERRAL_CONFLICT:")[1].trim()];
  if (/Self referral/.test(message)) return [403, "You cannot refer your own wedding or a linked client account."];
  if (/authentication required/i.test(message)) return [401, "Sign in to use client referrals."];
  if (/only available during new account registration/i.test(message)) return [403, "Referral links can only be applied when creating a new account."];
  if (/Invalid or withdrawn referral code/.test(message)) return [400, "This referral code is invalid or has been withdrawn. You can decline the referral and continue."];
  if (/Review the current referral terms|Confirm a valid referral policy/.test(message)) return [400, "Review the current terms and confirm valid referral settings."];
  if (/permission denied|access denied|staff|owner|leadership/i.test(message)) return [403, "Your role does not allow this referral action."];
  return [503, "The referral service could not complete the request."];
}
