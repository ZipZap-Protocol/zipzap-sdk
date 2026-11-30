# `@zipzap-protocol/sdk` ⚡

> Official TypeScript SDK for the **ZipZap Multi-Chain DEX & Cross-Chain Bridge Aggregator** — live on-chain DEX aggregation across **8 chains (30+ DEXs)** and cross-chain bridging across **50+ verified EVM & Solana mainnets**.

[![npm version](https://img.shields.io/npm/v/@zipzap-protocol/sdk.svg)](https://www.npmjs.com/package/@zipzap-protocol/sdk)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue.svg)](https://www.typescriptlang.org/)

---

## Features

- **Live On-Chain Multi-DEX & Multi-Hop EVM Quoting:** Queries Uniswap V3 / DragonSwap V3 (`0.01%`, `0.05%`, `0.30%`, `1.00%`), **Aerodrome** (Base Volatile & Stable), **Camelot V2** (Arbitrum), SushiSwap V2, BaseSwap V2, and DragonSwap V2 across **1-hop and 2-hop hub routes** (`WETH`/`WKAIA`/`USDC`/`USDT`) with automatic 60/40 cross-venue split optimization.
- **Live Solana Aggregation:** Multi-DEX SVM routing across Raydium, Orca Whirlpools, Meteora, and Phoenix (Jupiter v1) with classic SPL + Token-2022 balance support.
- **Executable Calldata & Smart Allowance Checks:** Builds ready-to-sign `ZipZapRouter.swap(...)` calldata (only requesting ERC-20 `approve` when on-chain allowance is insufficient) and serialized Solana `VersionedTransaction`s.
- **Pre-Flight Simulation & Settlement Decoding:** Dry-run swaps via `eth_call` / `simulateTransaction` and decode `SwapExecuted` logs (actual user output, fee charged, surplus captured).
- **50+ Mainnet Cross-Chain Bridge Meta-Aggregator (Auto-Discovered):** Queries **Across**, **Relay**, **deBridge DLN**, and **LI.FI** (Layerswap, Stargate V2, Mayan Swift) in parallel across **50+ verified EVM & Solana mainnets** (including Kaia, Ethereum, Base, Arbitrum, BSC, Polygon, OP, Solana, Avalanche, Monad, HyperEVM, MegaETH, Linea, Scroll, zkSync, and more — strictly mainnet-only with testnet & low-trust filtering) with `best_return` vs. `fastest` selection and live ETAs.
- **Dynamic Chain Auto-Discovery & Automatic 2-Hop Hub Fallback:** Calls `getSupportedBridgeChains()` to automatically pick up newly launched chains and drop deprecated ones (zero SDK update needed). When no single bridge connects two chains directly (e.g., Kaia -> Manta Pacific), automatically falls back to a **2-hop route** via **Arbitrum One / Base USDC**.
- **0.00% Upfront Swap Fee:** Surplus-capture fee model on EVM DEX swaps across Kaia (`8217`), Base (`8453`), Arbitrum (`42161`), Ethereum (`1`), BSC (`56`), Polygon (`137`), OP Mainnet (`10`), and Solana (`101`).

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

// 4. Discover all 50+ live verified mainnet bridge chains across LI.FI, Relay, Across & deBridge
const chains = await zipzap.getSupportedBridgeChains();
console.log(`Live mainnet bridge chains: ${chains.length}`);

// 5. Cross-chain quote across any of the 50+ mainnets (with automatic 2-hop fallback)
const bridge = await zipzap.getCrossChainQuote({
  sourceChainId: 8217, // Kaia
  destinationChainId: 56, // BSC (or any of the 50+ mainnets)
  tokenIn: "USDT",
  tokenOut: "USDT",
  amountIn: "50",
  priority: "best_return", // or "fastest"
});

console.log(bridge.aggregator, bridge.formattedEstimatedOutput, bridge.estimatedDurationText);
```

---

## Supported Networks & DEX Venues (8 Chains · 30+ DEXs · V2 + V3 + V4)

| Network | Chain ID | Integrated DEX Venues | ZipZapRouter |
| :--- | :---: | :--- | :--- |
| **Kaia Mainnet** | `8217` | DragonSwap V3 (incl. 0.1% tier), DragonSwap V2, **CapybaraDEX V3**, **CapybaraDEX V2**, **KLAYswap V3**, **KLAYswap V2**, **ClaimSwap V2** | `0x49d20E59Aa31Ba04F1FA6CD9a374A2d01A4228C6` |
| **Base Mainnet** | `8453` | **Uniswap V4**, Uniswap V3, PancakeSwap V3, Aerodrome (Volatile & Stable), Uniswap V2, SushiSwap V2 | `0x6A59007DB02466Bb421c5F1C7A9B6bd33ffC1Ad7` |
| **Arbitrum One** | `42161` | **Uniswap V4**, Uniswap V3, PancakeSwap V3, Camelot V2, SushiSwap V2, Uniswap V2 | `0x34608F078dfa55bdc87592a970f6B259C8712aE7` |
| **Ethereum Mainnet** | `1` | **Uniswap V4**, Uniswap V3, PancakeSwap V3, Uniswap V2, SushiSwap V2 | Live Quoting (Router Ready) |
| **BNB Smart Chain** | `56` | **Uniswap V4**, PancakeSwap V3, Uniswap V3, PancakeSwap V2, BiSwap V2 | Live Quoting (Router Ready) |
| **Polygon PoS** | `137` | **Uniswap V4**, Uniswap V3, QuickSwap V2, SushiSwap V2, Uniswap V2 | Live Quoting (Router Ready) |
| **OP Mainnet** | `10` | **Uniswap V4**, Uniswap V3, Velodrome V2 (Volatile & Stable), Uniswap V2 | Live Quoting (Router Ready) |
| **Solana Mainnet** | `101` | Raydium, Orca Whirlpools, Meteora, Phoenix (Jupiter v1) | Atomic Multi-DEX SVM Router |

---

## License

MIT
