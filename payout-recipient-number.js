// The fallback accepts only explicit Kenyan international notation.
// Old saved 07/01 numbers may still be displayed and compared canonically.
export const KENYAN_E164 = /^\+254[17]\d{8}$/;
export function displayKenyanNumber(value) {
  let digits = String(value || "").replace(/[^\d]/g, "");
  if (/^0[17]\d{8}$/.test(digits)) digits = "254" + digits.slice(1);
  return /^254[17]\d{8}$/.test(digits) ? "+" + digits : "";
}
export function validNumberConfirmation(first, second, saved) {
  return typeof first === "string" && typeof second === "string" &&
    KENYAN_E164.test(first) && first === second && first === displayKenyanNumber(saved);
}
export const PAYOUT_NUMBER_RISK_NOTICE = "I confirm this is the correct M-Pesa number. If I provide the wrong number, funds may go to the wrong person. To the extent permitted by law, Join Our Wedding is not liable for loss caused by an incorrect number I provide.";

