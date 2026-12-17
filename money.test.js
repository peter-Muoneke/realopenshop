import assert from "node:assert/strict";
import test from "node:test";
import { isValidAmount, toMinorUnits } from "../lib/money.js";
import { isValidUsdtTransactionHash, isValidUsdtWalletAddress } from "../lib/payment-validation.js";

test("validates positive listing amounts to two decimal places", () => {
  assert.equal(isValidAmount("25000"), true);
  assert.equal(isValidAmount("0.01"), true);
  assert.equal(isValidAmount("12.5"), true);
  assert.equal(isValidAmount("0"), false);
  assert.equal(isValidAmount("1.234"), false);
  assert.equal(isValidAmount("-4"), false);
  assert.equal(isValidAmount("1e3"), false);
});

test("converts decimal amounts to exact minor currency units", () => {
  assert.equal(toMinorUnits("25000"), 2_500_000);
  assert.equal(toMinorUnits("12.5"), 1_250);
  assert.equal(toMinorUnits("0.01"), 1);
});

test("rejects invalid amounts before payment initialization", () => {
  assert.throws(() => toMinorUnits("0"), TypeError);
  assert.throws(() => toMinorUnits("1.005"), TypeError);
});

test("validates USDT wallet and transaction formats for the selected network", () => {
  const tronWallet = `T${"1".repeat(33)}`;
  const tronHash = "a".repeat(64);
  const evmWallet = `0x${"a".repeat(40)}`;
  const evmHash = `0x${"b".repeat(64)}`;
  assert.equal(isValidUsdtWalletAddress("TRC20", tronWallet), true);
  assert.equal(isValidUsdtTransactionHash("TRC20", tronHash), true);
  assert.equal(isValidUsdtWalletAddress("ERC20", evmWallet), true);
  assert.equal(isValidUsdtTransactionHash("Polygon", evmHash), true);
  assert.equal(isValidUsdtWalletAddress("TRC20", evmWallet), false);
  assert.equal(isValidUsdtTransactionHash("BEP20", tronHash), false);
});
