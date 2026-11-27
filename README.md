# `@zipzap-protocol/sdk` ⚡

> Official TypeScript SDK for the **ZipZap Multi-Chain DEX Aggregator** across **Kaia, Base, Arbitrum, and Solana**.

[![npm version](https://img.shields.io/npm/v/@zipzap-protocol/sdk.svg)](https://www.npmjs.com/package/@zipzap-protocol/sdk)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue.svg)](https://www.typescriptlang.org/)

---

## Features

- **Live On-Chain Multi-DEX & Multi-Hop EVM Quoting:** Queries Uniswap V3 / DragonSwap V3 (`0.01%`, `0.05%`, `0.30%`, `1.00%`), **Aerodrome** (Base Volatile & Stable), **Camelot V2** (Arbitrum), SushiSwap V2, BaseSwap V2, and DragonSwap V2 across **1-hop and 2-hop hub routes** (`WETH`/`WKAIA`/`USDC`/`USDT`) with automatic 60/40 cross-venue split optimization.
- **Live Solana Aggregation:** Multi-DEX SVM routing across Raydium, Orca Whirlpools, Meteora, and Phoenix (Jupiter v1) with classic SPL + Token-2022 balance support.
- **Executable Calldata & Smart Allowance Checks:** Builds ready-to-sign `ZipZapRouter.swap(...)` calldata (only requesting ERC-20 `approve` when on-chain allowance is insufficient) and serialized Solana `VersionedTransaction`s.
- **Pre-Flight Simulation & Settlement Decoding:** Dry-run swaps via `eth_call` / `simulateTransaction` and decode `SwapExecuted` logs (actual user output, fee charged, surplus captured).
- **0.00% Upfront Protocol Fee:** Surplus-capture fee model across Kaia (`8217`), Base (`8453`), Arbitrum (`42161`), and Solana (`101`).

---

## Installation

```bash
npm install @zipzap-protocol/sdk
```

---

## Quick Start

```ts
import { ZipZapClient } from "@zipzap-protocol/sdk";

const zipzap = new ZipZapClient();

// 1. Fetch a live on-chain quote (Base: 0.1 ETH -> USDC)
const quote = await zipzap.getQuote({
  chainId: 8453,
  tokenIn: "ETH",
  tokenOut: "USDC",
  amountIn: "0.1",
  slippageToleranceBps: 50,
});

console.log(quote.bestDex, quote.formattedExpectedOutput, "USDC");

// 2. Build executable ZipZapRouter calldata (with live ERC-20 allowance check)
const built = await zipzap.buildSwapTx({
  chainId: 8453,
  userAddress: "0xYourWalletAddress",
  tokenIn: "ETH",
  tokenOut: "USDC",
  amountIn: quote.amountIn,
  quotedExpectedOutput: quote.quotedExpectedOutput,
  minOutputAmount: quote.minOutputAmount,
  routes: quote.routes,
});

// 3. Pre-flight dry-run simulation
const sim = await zipzap.simulateSwap({
  chainId: 8453,
  from: built.transaction.from,
  to: built.transaction.to,
  data: built.transaction.data,
  value: built.transaction.value,
});

console.log("Gas estimate:", sim.gasEstimate, "Will revert:", sim.willRevert);
```

---

## Supported Networks

| Network | Chain ID | ZipZapRouter |
| :--- | :---: | :--- |
| **Kaia Mainnet** | `8217` | `0x49d20E59Aa31Ba04F1FA6CD9a374A2d01A4228C6` |
| **Base Mainnet** | `8453` | `0x6A59007DB02466Bb421c5F1C7A9B6bd33ffC1Ad7` |
| **Arbitrum One** | `42161` | `0x34608F078dfa55bdc87592a970f6B259C8712aE7` |
| **Solana Mainnet** | `101` | Atomic Multi-DEX SVM Router |

---

## License

MIT
