export function isValidUsdtWalletAddress(network, address) {
  if (typeof address !== "string") return false;
  if (network === "TRC20") return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address);
  if (["ERC20", "Polygon", "BEP20"].includes(network)) return /^0x[a-fA-F0-9]{40}$/.test(address);
  return false;
}

export function isValidUsdtTransactionHash(network, hash) {
  if (typeof hash !== "string") return false;
  if (network === "TRC20") return /^[a-fA-F0-9]{64}$/.test(hash);
  if (["ERC20", "Polygon", "BEP20"].includes(network)) return /^0x[a-fA-F0-9]{64}$/.test(hash);
  return false;
}
