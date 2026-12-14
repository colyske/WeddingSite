// Current Safaricom public tariffs. Amounts in/out are minor KES units.
// The pilot uses only the zero-fee bands (KES 1–100) for Paybill collection and
// B2C payout. Higher Paybill bands depend on the merchant's selected bouquet;
// unknown tariff cases intentionally return null rather than guessing.
export function safaricomPaybillCollectionFeeMinor(amountMinor) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 100) return null;
  if (amountMinor <= 10_000) return 0;
  return null;
}

export function safaricomB2cBusinessFeeMinor(amountMinor, { destination = "mpesa" } = {}) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 100 ||
      !["mpesa", "airtel", "tkash"].includes(destination)) return null;
  const kes = amountMinor / 100;
  if (kes <= 100) return 0;
  if (destination === "mpesa") {
    if (kes <= 1_500) return 500;
    if (kes <= 5_000) return 900;
    if (kes <= 20_000) return 1_100;
    if (kes <= 250_000) return 1_300;
  } else {
    if (kes <= 1_500) return 500;
    if (kes <= 5_000) return 900;
    if (kes <= 7_500) return 1_100;
    if (kes <= 250_000) return 1_300;
  }
  return null;
}
