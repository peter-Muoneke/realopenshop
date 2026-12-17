export function isValidAmount(value) {
  return typeof value === "string" &&
    /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(value) &&
    Number(value) > 0;
}

export function toMinorUnits(value) {
  if (!isValidAmount(String(value))) {
    throw new TypeError("Amount must be a positive decimal with no more than two fraction digits.");
  }
  const [whole, fraction = ""] = String(value).split(".");
  const minorUnits = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (!Number.isSafeInteger(minorUnits)) {
    throw new RangeError("Amount is too large to represent safely in minor units.");
  }
  return minorUnits;
}