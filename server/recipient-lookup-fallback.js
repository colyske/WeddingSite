// A missing lookup is not the same as a provider-reported mismatch.
export function mayUsePayoutNumberFallback(error) {
  if (error?.name !== "RecipientLookupError") return false;
  const code = error.recipientLookupCode;
  if (code === "provider_auth" || code === "not_configured") return true;
  if (code !== "provider_request") return false;
  const status = error.providerStatus;
  return status == null || [401,403,404,408,429].includes(status) || (Number.isInteger(status) && status >= 500 && status < 600);
}

