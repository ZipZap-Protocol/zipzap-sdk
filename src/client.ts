import {
  createPublicClient,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  formatEther,
  formatUnits,
  http,
  isAddress,
  isHex,
  type PublicClient,
} from "viem";
import { arbitrum, base } from "viem/chains";
import { Connection, LAMPORTS_PER_SOL, PublicKey, VersionedTransaction } from "@solana/web3.js";
import {
  AERODROME_ROUTER_ABI,
  CAMELOT_V2_ROUTER_ABI,
  ChainConfig,
  ERC20_ABI,
  KLAYSWAP_V2_FACTORY_ABI,
  KLAYSWAP_V2_POOL_ABI,
  QUOTER_V2_ABI,
  SUPPORTED_CHAINS,
  SWAPROUTER02_ABI,
  UNIVERSAL_ROUTER_ABI,
  V2_FACTORY_ABI,
  V2_PAIR_STATE_ABI,
  V2_ROUTER_ABI,
  V3_FACTORY_ABI,
  V3_POOL_STATE_ABI,
  V3_ROUTER_V1_ABI,
  V4_QUOTER_ABI,
  ZERO_ADDRESS,
  ZIPZAP_ROUTER_ABI,
} from "./constants/contracts.js";
import { CHAIN_TOKENS, resolveToken, type TokenInfo } from "./constants/tokens.js";

const PROTOCOL_BRIDGE_FEE = {
  feeBps: 15,
  evmRecipient: "0x68bb19F667403cCc5f01881A58D44bA872A3fdD4" as `0x${string}`,
  solanaRecipient: "CUzz68q7BraxfLQuk2LXkJF3hL8SXLsB1F6t2rVXnKQt",
  lifiIntegrator: "zipzap",
} as const;

export interface ZipZapClientOptions {
  /** Optional custom RPC URL overrides keyed by chainId */
  rpcUrls?: Record<number, string>;
  /** Optional Jupiter API key for higher Solana rate limits */
  jupiterApiKey?: string;
  /** Optional LI.FI API key (x-lifi-api-key) for higher cross-chain quote rate limits */
  lifiApiKey?: string;
}

export interface QuoteParams {
  chainId: number;
  tokenIn: string;
  tokenOut: string;
  /** Human-readable amount (e.g. "0.1", "100") or atomic units (wei / lamports) */
  amountIn: string;
  /** Explicitly specify whether amountIn is "atomic" (wei/lamports), "human", or "auto" (default) */
  amountMode?: "auto" | "human" | "atomic";
  slippageToleranceBps?: number;
  recipient?: string;
}

export interface BuildSwapTxParams {
  chainId: number;
  userAddress: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  minOutputAmount?: string;
  quotedExpectedOutput?: string;
  recipient?: string;
  deadlineSeconds?: number;
  routes?: any[];
  rawJupiterQuote?: any;
}

export interface SimulateSwapParams {
  chainId: number;
  from?: string;
  to?: string;
  data?: string;
  value?: string;
  serializedSolanaTx?: string;
}

export type BridgeAggregatorName = "Across" | "Relay" | "deBridge DLN" | "LI.FI";

export interface DynamicBridgeChain {
  chainId: number;
  name: string;
  vm: "evm" | "solana";
  nativeSymbol: string;
  nativeDecimals: number;
  logoUri?: string;
  bridges: BridgeAggregatorName[];
}

export interface VerifiedBridgeToken extends TokenInfo {
  logoURI?: string;
  priceUsd?: string;
  verified: boolean;
}

export interface BridgeCandidate {
  aggregator: BridgeAggregatorName;
  bridgeProvider: string;
  estimatedOutput: string;
  formattedEstimatedOutput: string;
  minOutputAmount: string;
  estimatedDurationSeconds: number;
  estimatedDurationText: string;
  outputDecimals?: number;
  approvalAddress?: string;
  transactionRequest?: any;
}

export interface CrossChainQuoteParams {
  sourceChainId: number;
  destinationChainId: number;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  /** Explicitly specify whether amountIn is "atomic" (wei/lamports), "human", or "auto" (default) */
  amountMode?: "auto" | "human" | "atomic";
  /** Optional input token decimals (auto-resolved for known tokens & native currency; defaults to 18 on EVM, 9 on Solana) */
  tokenInDecimals?: number;
  /** Optional output token decimals (auto-resolved from quote response / known tokens) */
  tokenOutDecimals?: number;
  fromAddress?: string;
  /** Optional destination address (required for EVM <-> Solana swaps if different from fromAddress) */
  toAddress?: string;
  /** Sort winner by highest output ("best_return", default) or shortest fill time ("fastest") */
  priority?: "best_return" | "fastest";
  /** Automatically fall back to a 2-hop route via a liquid hub chain (Arbitrum/Base USDC) if no 1-hop bridge exists (default: true) */
  allowMultiHop?: boolean;
  /** Automatically pre-swap non-bridgeable source tokens (e.g. KAIA -> USDT on Kaia) via ZipZap DEX or same-chain bridge swap before bridging (default: true) */
  allowSourceSwap?: boolean;
  /** Automatically post-swap on destination chain when tokenOut is not directly bridgeable (e.g. Base USDC -> Kaia KAIA via Kaia USDT) (default: true) */
  allowDestinationSwap?: boolean;
}

const V3_FEE_TIERS = [100, 500, 3000, 10000] as const;

function parseAtomicAmount(
  amountStr: string,
  decimals: number,
  mode: "auto" | "human" | "atomic" = "auto"
): string {
  const trimmed = amountStr.trim();
  if (mode === "atomic") {
    return BigInt(trimmed).toString();
  }
  if (trimmed.includes(".")) {
    const [whole, dec = ""] = trimmed.split(".");
    const paddedDec = (dec + "0".repeat(decimals)).slice(0, decimals);
    const atomic = BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(paddedDec || "0");
    return atomic.toString();
  }
  if (mode === "human") {
    return (BigInt(trimmed) * 10n ** BigInt(decimals)).toString();
  }
  if (BigInt(trimmed) <= 100_000n && decimals >= 6) {
    return (BigInt(trimmed) * 10n ** BigInt(decimals)).toString();
  }
  return trimmed;
}

export class ZipZapClient {
  private readonly rpcUrls: Record<number, string>;
  private readonly jupiterApiKey?: string;
  private readonly lifiApiKey?: string;
  private bridgeChainsCache: { fetchedAt: number; chains: DynamicBridgeChain[] } | null = null;
  private readonly bridgeTokensCache = new Map<number, { fetchedAt: number; tokens: VerifiedBridgeToken[] }>();
  private static readonly BRIDGE_CHAINS_TTL_MS = 10 * 60 * 1000;

  constructor(options: ZipZapClientOptions = {}) {
    this.rpcUrls = options.rpcUrls || {};
    this.jupiterApiKey = options.jupiterApiKey;
    this.lifiApiKey = options.lifiApiKey;
  }

  private getChain(chainId: number): ChainConfig {
    const baseCfg = SUPPORTED_CHAINS[chainId];
    if (!baseCfg) {
      throw new Error(`Unsupported chainId: ${chainId}`);
    }
    const customRpc = this.rpcUrls[chainId];
    return customRpc ? { ...baseCfg, rpcUrl: customRpc } : baseCfg;
  }

  private getEvmClient(chain: ChainConfig): PublicClient {
    const viemChain: any =
      chain.chainId === 8453
        ? base
        : chain.chainId === 42161
          ? arbitrum
          : {
              id: chain.chainId,
              name: chain.name,
              nativeCurrency: chain.nativeCurrency,
              rpcUrls: { default: { http: [chain.rpcUrl] } },
            };
    return createPublicClient({
      chain: viemChain,
      transport: http(chain.rpcUrl),
    }) as PublicClient;
  }

  private getJupiterConfig() {
    const baseUrl = this.jupiterApiKey
      ? "https://api.jup.ag/swap/v1"
      : "https://lite-api.jup.ag/swap/v1";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.jupiterApiKey) {
      headers["x-api-key"] = this.jupiterApiKey;
    }
    return { baseUrl, headers };
  }

  public getChains(): ChainConfig[] {
    return Object.values(SUPPORTED_CHAINS).map((c) => this.getChain(c.chainId));
  }

  public getTokens(chainId: number, search?: string): TokenInfo[] {
    const tokens = CHAIN_TOKENS[chainId] || [];
    if (!search) return tokens;
    const q = search.trim().toLowerCase();
    return tokens.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.address.toLowerCase().includes(q)
    );
  }

  public async getBalances(params: {
    chainId: number;
    walletAddress: string;
    tokenAddresses?: string[];
  }) {
    const { chainId, walletAddress, tokenAddresses } = params;
    const chain = this.getChain(chainId);

    if (chain.vm === "solana") {
      const connection = new Connection(chain.rpcUrl, "confirmed");
      const pubkey = new PublicKey(walletAddress);
      const lamports = await connection.getBalance(pubkey);

      const balances: Array<{ symbol: string; address: string; balance: string; decimals: number }> = [
        {
          symbol: "SOL",
          address: chain.wrappedNative,
          balance: (lamports / LAMPORTS_PER_SOL).toString(),
          decimals: 9,
        },
      ];

      const splPrograms = [
        new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
        new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"),
      ];

      for (const programId of splPrograms) {
        try {
          const accounts = await connection.getParsedTokenAccountsByOwner(pubkey, { programId });
          for (const acct of accounts.value) {
            const info = acct.account.data.parsed.info;
            const amount = info.tokenAmount;
            if (Number(amount.uiAmount || 0) > 0) {
              const known = resolveToken(chainId, info.mint);
              balances.push({
                symbol: known?.symbol || "SPL",
                address: info.mint,
                balance: amount.uiAmountString,
                decimals: amount.decimals,
              });
            }
          }
        } catch {
          // continue on partial failure
        }
      }

      return { chainId, walletAddress, balances };
    }

    if (!isAddress(walletAddress)) {
      throw new Error(`Invalid EVM address: ${walletAddress}`);
    }

    const client = this.getEvmClient(chain);
    const nativeBalance = await client.getBalance({ address: walletAddress as `0x${string}` });
    const balances: Array<{ symbol: string; address: string; balance: string; decimals: number }> = [
      {
        symbol: chain.nativeCurrency.symbol,
        address: ZERO_ADDRESS,
        balance: formatUnits(nativeBalance, chain.nativeCurrency.decimals),
        decimals: chain.nativeCurrency.decimals,
      },
    ];

    const list = tokenAddresses
      ? tokenAddresses.map(
          (addr) => resolveToken(chainId, addr) || { address: addr, symbol: "ERC20", name: "Token", decimals: 18 }
        )
      : CHAIN_TOKENS[chainId] || [];

    for (const token of list) {
      if (!isAddress(token.address) || token.address.toLowerCase() === ZERO_ADDRESS) continue;
      try {
        const bal = (await client.readContract({
          address: token.address as `0x${string}`,
          abi: ERC20_ABI,
          functionName: "balanceOf",
          args: [walletAddress as `0x${string}`],
        })) as bigint;
        balances.push({
          symbol: token.symbol,
          address: token.address,
          balance: formatUnits(bal, token.decimals),
          decimals: token.decimals,
        });
      } catch {
        // skip unreadable token
      }
    }

    return { chainId, walletAddress, balances };
  }

  public async getQuote(params: QuoteParams) {
    const { chainId, slippageToleranceBps = 50, recipient } = params;
    const chain = this.getChain(chainId);
    const tokenInInfo = resolveToken(chainId, params.tokenIn);
    const tokenOutInfo = resolveToken(chainId, params.tokenOut);
    const inputAddr = tokenInInfo?.address || params.tokenIn;
    const outputAddr = tokenOutInfo?.address || params.tokenOut;

    if (chain.vm === "solana") {
      const inDecimals = tokenInInfo?.decimals ?? 9;
      const outDecimals = tokenOutInfo?.decimals ?? 6;
      const rawAmount = parseAtomicAmount(params.amountIn, inDecimals, params.amountMode);
      const { baseUrl, headers } = this.getJupiterConfig();

      const res = await fetch(
        `${baseUrl}/quote?inputMint=${inputAddr}&outputMint=${outputAddr}&amount=${rawAmount}&slippageBps=${slippageToleranceBps}`,
        { headers }
      );
      const data: any = await res.json();
      if (!res.ok || data.error) {
        throw new Error(`Solana quote failed: ${data.error || res.statusText}`);
      }

      const routePlan = Array.isArray(data.routePlan) ? data.routePlan : [];
      const dexLabels = routePlan
        .map((r: any) => r?.swapInfo?.label)
        .filter((l: unknown): l is string => typeof l === "string" && l.length > 0);

      return {
        success: true,
        chainId: 101,
        chainName: chain.name,
        vm: "solana" as const,
        aggregator: "ZipZap Multi-DEX SVM Router",
        tokenIn: { address: inputAddr, symbol: tokenInInfo?.symbol || "SPL", decimals: inDecimals },
        tokenOut: { address: outputAddr, symbol: tokenOutInfo?.symbol || "SPL", decimals: outDecimals },
        amountIn: rawAmount,
        formattedAmountIn: formatUnits(BigInt(rawAmount), inDecimals),
        quotedExpectedOutput: String(data.outAmount),
        formattedExpectedOutput: formatUnits(BigInt(data.outAmount), outDecimals),
        minOutputAmount: String(data.otherAmountThreshold),
        priceImpactPct: data.priceImpactPct ?? "0",
        dexLabels,
        routePlan,
        rawJupiterQuote: data,
      };
    }

    if (!chain.dex) {
      throw new Error(`DEX quoter configuration unavailable for chain ${chainId}`);
    }

    const inDecimals = tokenInInfo?.decimals ?? 18;
    const outDecimals = tokenOutInfo?.decimals ?? 18;
    const atomicAmountIn = BigInt(parseAtomicAmount(params.amountIn, inDecimals, params.amountMode));

    const isNativeIn =
      tokenInInfo?.isNative === true ||
      inputAddr.toLowerCase() === ZERO_ADDRESS ||
      params.tokenIn.trim().toLowerCase() === "native";
    const isNativeOut =
      tokenOutInfo?.isNative === true ||
      outputAddr.toLowerCase() === ZERO_ADDRESS ||
      params.tokenOut.trim().toLowerCase() === "native";

    const poolTokenIn = (isNativeIn ? chain.wrappedNative : inputAddr) as `0x${string}`;
    const poolTokenOut = (isNativeOut ? chain.wrappedNative : outputAddr) as `0x${string}`;
    if (poolTokenIn.toLowerCase() === poolTokenOut.toLowerCase()) {
      throw new Error("Input and output tokens cannot be identical");
    }

    const client = this.getEvmClient(chain);
    const dex = chain.dex;
    const zipZapRouter = (chain.routerAddress || ZERO_ADDRESS) as `0x${string}`;

    interface EvmCandidate {
      dex: string;
      venue: string;
      hops: 1 | 2;
      feeTier?: number;
      path: string[];
      amountOut: bigint;
      requote: (amt: bigint) => Promise<bigint | null>;
      encodeStep: (amt: bigint, deadline: bigint) => {
        protocol: number;
        pool: `0x${string}`;
        tokenIn: `0x${string}`;
        tokenOut: `0x${string}`;
        data: `0x${string}`;
      };
    }

    const encodeV3Single = (
      style: "swapRouterV1" | "swapRouter02",
      fee: number,
      amt: bigint,
      deadline: bigint
    ): `0x${string}` =>
      style === "swapRouterV1"
        ? encodeFunctionData({
            abi: V3_ROUTER_V1_ABI,
            functionName: "exactInputSingle",
            args: [
              {
                tokenIn: poolTokenIn,
                tokenOut: poolTokenOut,
                fee,
                recipient: zipZapRouter,
                deadline,
                amountIn: amt,
                amountOutMinimum: 0n,
                sqrtPriceLimitX96: 0n,
              },
            ],
          })
        : encodeFunctionData({
            abi: SWAPROUTER02_ABI,
            functionName: "exactInputSingle",
            args: [
              {
                tokenIn: poolTokenIn,
                tokenOut: poolTokenOut,
                fee,
                recipient: zipZapRouter,
                amountIn: amt,
                amountOutMinimum: 0n,
                sqrtPriceLimitX96: 0n,
              },
            ],
          });

    const encodeV3Multi = (
      style: "swapRouterV1" | "swapRouter02",
      packedPath: `0x${string}`,
      amt: bigint,
      deadline: bigint
    ): `0x${string}` =>
      style === "swapRouterV1"
        ? encodeFunctionData({
            abi: V3_ROUTER_V1_ABI,
            functionName: "exactInput",
            args: [{ path: packedPath, recipient: zipZapRouter, deadline, amountIn: amt, amountOutMinimum: 0n }],
          })
        : encodeFunctionData({
            abi: SWAPROUTER02_ABI,
            functionName: "exactInput",
            args: [{ path: packedPath, recipient: zipZapRouter, amountIn: amt, amountOutMinimum: 0n }],
          });

    const quoteV2Path =
      (v2Addr: `0x${string}`, path: `0x${string}`[]) =>
      async (amt: bigint): Promise<bigint | null> => {
        try {
          const amounts = (await client.readContract({
            address: v2Addr,
            abi: V2_ROUTER_ABI,
            functionName: "getAmountsOut",
            args: [amt, path],
          })) as readonly bigint[];
          const out = amounts[amounts.length - 1];
          return out && out > 0n ? out : null;
        } catch {
          return null;
        }
      };

    const quoteTasks: Array<Promise<EvmCandidate | null>> = [];

    // 0. Direct Uniswap V4 (Singleton PoolManager + V4Quoter + UniversalRouter)
    const v4Tiers: Array<[number, number]> = [
      [100, 1],
      [500, 10],
      [3000, 60],
      [10000, 200],
    ];
    for (const v4 of dex.v4Venues || []) {
      // Uniswap V4 natively uses address(0) for native gas currency (ETH/POL/BNB)
      const v4In = (isNativeIn ? ZERO_ADDRESS : poolTokenIn) as `0x${string}`;
      const v4Out = (isNativeOut ? ZERO_ADDRESS : poolTokenOut) as `0x${string}`;
      const [currency0, currency1] =
        v4In.toLowerCase() < v4Out.toLowerCase() ? [v4In, v4Out] : [v4Out, v4In];
      const zeroForOne = v4In.toLowerCase() === currency0.toLowerCase();

      for (const [fee, tickSpacing] of v4Tiers) {
        const poolKey = { currency0, currency1, fee, tickSpacing, hooks: ZERO_ADDRESS };
        const qFn = async (amt: bigint): Promise<bigint | null> => {
          try {
            if (amt > (1n << 128n) - 1n) return null;
            const res = await client.readContract({
              address: v4.quoter,
              abi: V4_QUOTER_ABI,
              functionName: "quoteExactInputSingle",
              args: [{ poolKey, zeroForOne, exactAmount: amt, hookData: "0x" }],
            });
            const out = (res as readonly [bigint, bigint])[0];
            return out > 0n ? out : null;
          } catch {
            return null;
          }
        };
        quoteTasks.push(
          qFn(atomicAmountIn).then((out) =>
            out
              ? {
                  dex: `${v4.name} (${fee / 10000}%)`,
                  venue: v4.id,
                  hops: 1,
                  feeTier: fee,
                  path: [v4In, v4Out],
                  amountOut: out,
                  requote: qFn,
                  encodeStep: (amt, deadline) => {
                    // Encode UniversalRouter V4_SWAP (command 0x10) with actions:
                    // SWAP_EXACT_IN_SINGLE (0x06) + SETTLE_ALL (0x0c) + TAKE_ALL (0x0f)
                    const actions = "0x060c0f" as `0x${string}`;
                    const swapParam = encodeAbiParameters(
                      [
                        {
                          type: "tuple",
                          components: [
                            {
                              name: "poolKey",
                              type: "tuple",
                              components: [
                                { name: "currency0", type: "address" },
                                { name: "currency1", type: "address" },
                                { name: "fee", type: "uint24" },
                                { name: "tickSpacing", type: "int24" },
                                { name: "hooks", type: "address" },
                              ],
                            },
                            { name: "zeroForOne", type: "bool" },
                            { name: "amountIn", type: "uint128" },
                            { name: "amountOutMinimum", type: "uint128" },
                            { name: "hookData", type: "bytes" },
                          ],
                        },
                      ],
                      [{ poolKey, zeroForOne, amountIn: amt, amountOutMinimum: 0n, hookData: "0x" }]
                    );
                    const settleParam = encodeAbiParameters(
                      [{ type: "address" }, { type: "uint256" }],
                      [v4In, amt]
                    );
                    const takeParam = encodeAbiParameters(
                      [{ type: "address" }, { type: "uint256" }],
                      [v4Out, 0n]
                    );
                    const v4SwapInput = encodeAbiParameters(
                      [{ type: "bytes" }, { type: "bytes[]" }],
                      [actions, [swapParam, settleParam, takeParam]]
                    );
                    return {
                      protocol: 2,
                      pool: v4.universalRouter,
                      tokenIn: v4In,
                      tokenOut: v4Out,
                      data: encodeFunctionData({
                        abi: UNIVERSAL_ROUTER_ABI,
                        functionName: "execute",
                        args: ["0x10", [v4SwapInput], deadline],
                      }),
                    };
                  },
                }
              : null
          )
        );
      }
    }

    // 1. Direct V3 across all configured V3 venues (Uniswap V3, PancakeSwap V3, DragonSwap V3, etc.)
    for (const v3 of dex.v3Venues) {
      const tiers = v3.feeTiers || V3_FEE_TIERS;
      for (const fee of tiers) {
        const qFn = async (amt: bigint): Promise<bigint | null> => {
          try {
            const res = await client.readContract({
              address: v3.quoter,
              abi: QUOTER_V2_ABI,
              functionName: "quoteExactInputSingle",
              args: [{ tokenIn: poolTokenIn, tokenOut: poolTokenOut, amountIn: amt, fee, sqrtPriceLimitX96: 0n }],
            });
            const out = (res as readonly [bigint, bigint, number, bigint])[0];
            return out > 0n ? out : null;
          } catch {
            return null;
          }
        };
        quoteTasks.push(
          qFn(atomicAmountIn).then((out) =>
            out
              ? {
                  dex: `${v3.name} (${fee / 10000}%)`,
                  venue: v3.id,
                  hops: 1,
                  feeTier: fee,
                  path: [poolTokenIn, poolTokenOut],
                  amountOut: out,
                  requote: qFn,
                  encodeStep: (amt, deadline) => ({
                    protocol: 2,
                    pool: v3.router,
                    tokenIn: poolTokenIn,
                    tokenOut: poolTokenOut,
                    data: encodeV3Single(v3.style, fee, amt, deadline),
                  }),
                }
              : null
          )
        );
      }
    }

    // 2. Direct V2 across all configured V2 venues (Uniswap V2, SushiSwap V2, PancakeSwap V2, QuickSwap V2, BiSwap V2, DragonSwap V2)
    for (const v2 of dex.v2Venues) {
      const directPath: `0x${string}`[] = [poolTokenIn, poolTokenOut];
      const qFn = quoteV2Path(v2.router, directPath);
      quoteTasks.push(
        qFn(atomicAmountIn).then((out) =>
          out
            ? {
                dex: v2.name,
                venue: v2.id,
                hops: 1,
                path: directPath,
                amountOut: out,
                requote: qFn,
                encodeStep: (amt, deadline) => ({
                  protocol: 2,
                  pool: v2.router,
                  tokenIn: poolTokenIn,
                  tokenOut: poolTokenOut,
                  data: encodeFunctionData({
                    abi: V2_ROUTER_ABI,
                    functionName: "swapExactTokensForTokens",
                    args: [amt, 0n, directPath, zipZapRouter, deadline],
                  }),
                }),
              }
            : null
        )
      );
    }

    // 3. Direct Solidly / ve(3,3) venues (Aerodrome on Base, Velodrome V2 on Optimism — volatile & stable)
    for (const sol of dex.solidlyVenues || []) {
      for (const stable of [false, true]) {
        const routesArg = [{ from: poolTokenIn, to: poolTokenOut, stable, factory: sol.factory }];
        const qFn = async (amt: bigint): Promise<bigint | null> => {
          try {
            const amounts = (await client.readContract({
              address: sol.router,
              abi: AERODROME_ROUTER_ABI,
              functionName: "getAmountsOut",
              args: [amt, routesArg],
            })) as readonly bigint[];
            const out = amounts[amounts.length - 1];
            return out && out > 0n ? out : null;
          } catch {
            return null;
          }
        };
        quoteTasks.push(
          qFn(atomicAmountIn).then((out) =>
            out
              ? {
                  dex: `${sol.name} (${stable ? "Stable" : "Volatile"})`,
                  venue: sol.id,
                  hops: 1,
                  path: [poolTokenIn, poolTokenOut],
                  amountOut: out,
                  requote: qFn,
                  encodeStep: (amt, deadline) => ({
                    protocol: 2,
                    pool: sol.router,
                    tokenIn: poolTokenIn,
                    tokenOut: poolTokenOut,
                    data: encodeFunctionData({
                      abi: AERODROME_ROUTER_ABI,
                      functionName: "swapExactTokensForTokens",
                      args: [amt, 0n, routesArg, zipZapRouter, deadline],
                    }),
                  }),
                }
              : null
          )
        );
      }
    }

    // 4. Direct Camelot V2 venues (Arbitrum)
    for (const cam of dex.camelotVenues || []) {
      const directPath: `0x${string}`[] = [poolTokenIn, poolTokenOut];
      const qFn = quoteV2Path(cam.router, directPath);
      quoteTasks.push(
        qFn(atomicAmountIn).then((out) =>
          out
            ? {
                dex: cam.name,
                venue: cam.id,
                hops: 1,
                path: directPath,
                amountOut: out,
                requote: qFn,
                encodeStep: (amt, deadline) => ({
                  protocol: 2,
                  pool: cam.router,
                  tokenIn: poolTokenIn,
                  tokenOut: poolTokenOut,
                  data: encodeFunctionData({
                    abi: CAMELOT_V2_ROUTER_ABI,
                    functionName: "swapExactTokensForTokensSupportingFeeOnTransferTokens",
                    args: [amt, 0n, directPath, zipZapRouter, ZERO_ADDRESS, deadline],
                  }),
                }),
              }
            : null
        )
      );
    }

    // 4b. Direct V3 Factory Venues (e.g., KLAYswap V3 on Kaia — direct pool quote & native ProtocolType.V3 execution)
    for (const v3f of dex.v3FactoryVenues || []) {
      const tiers = v3f.feeTiers || V3_FEE_TIERS;
      for (const fee of tiers) {
        quoteTasks.push(
          (async (): Promise<EvmCandidate | null> => {
            try {
              const poolAddr = (await client.readContract({
                address: v3f.factory,
                abi: V3_FACTORY_ABI,
                functionName: "getPool",
                args: [poolTokenIn, poolTokenOut, fee],
              })) as `0x${string}`;
              if (!poolAddr || poolAddr.toLowerCase() === ZERO_ADDRESS) return null;

              const [token0, liquidity, slot0] = await Promise.all([
                client.readContract({ address: poolAddr, abi: V3_POOL_STATE_ABI, functionName: "token0" }) as Promise<`0x${string}`>,
                client.readContract({ address: poolAddr, abi: V3_POOL_STATE_ABI, functionName: "liquidity" }) as Promise<bigint>,
                client.readContract({ address: poolAddr, abi: V3_POOL_STATE_ABI, functionName: "slot0" }) as Promise<readonly [bigint, ...any[]]>,
              ]);

              const sqrtPriceX96 = slot0[0];
              if (!liquidity || liquidity <= 0n || !sqrtPriceX96 || sqrtPriceX96 <= 0n) return null;

              const zeroForOne = poolTokenIn.toLowerCase() === token0.toLowerCase();
              const Q96 = 1n << 96n;

              // Concentrated liquidity single-tick math with fee deduction
              const quotePool = (amt: bigint): bigint | null => {
                const amtAfterFee = (amt * BigInt(1_000_000 - fee)) / 1_000_000n;
                if (amtAfterFee <= 0n) return null;
                if (zeroForOne) {
                  // delta(1/sqrtP) = amtAfterFee / L -> nextSqrtP = (L * Q96 * sqrtP) / (L * Q96 + amtAfterFee * sqrtP)
                  const denom = liquidity * Q96 + amtAfterFee * sqrtPriceX96;
                  if (denom <= 0n) return null;
                  const nextSqrtP = (liquidity * Q96 * sqrtPriceX96) / denom;
                  if (nextSqrtP >= sqrtPriceX96) return null;
                  const out = (liquidity * (sqrtPriceX96 - nextSqrtP)) / Q96;
                  return out > 0n ? out : null;
                } else {
                  // delta(sqrtP) = (amtAfterFee * Q96) / L -> out = L * (nextSqrtP - sqrtP) * Q96 / (nextSqrtP * sqrtP)
                  const deltaSqrtP = (amtAfterFee * Q96) / liquidity;
                  const nextSqrtP = sqrtPriceX96 + deltaSqrtP;
                  if (nextSqrtP <= sqrtPriceX96) return null;
                  const out = (liquidity * Q96 * (nextSqrtP - sqrtPriceX96)) / (nextSqrtP * sqrtPriceX96);
                  return out > 0n ? out : null;
                }
              };

              const out = quotePool(atomicAmountIn);
              if (!out) return null;

              return {
                dex: `${v3f.name} (${fee / 10000}%)`,
                venue: v3f.id,
                hops: 1,
                feeTier: fee,
                path: [poolTokenIn, poolTokenOut],
                amountOut: out,
                requote: async (amt) => quotePool(amt),
                encodeStep: () => ({
                  protocol: 1, // Native ZipZapRouter ProtocolType.V3 (direct pool swap!)
                  pool: poolAddr,
                  tokenIn: poolTokenIn,
                  tokenOut: poolTokenOut,
                  data: "0x" as `0x${string}`,
                }),
              };
            } catch {
              return null;
            }
          })()
        );
      }
    }

    // 4c. Direct KLAYswap V2 Venues (Kaia classic factory tokenToPool + estimatePos)
    for (const klay of dex.klayswapV2Venues || []) {
      quoteTasks.push(
        (async (): Promise<EvmCandidate | null> => {
          try {
            const klayIn = (isNativeIn ? ZERO_ADDRESS : poolTokenIn) as `0x${string}`;
            const klayOut = (isNativeOut ? ZERO_ADDRESS : poolTokenOut) as `0x${string}`;
            const poolAddr = (await client.readContract({
              address: klay.factory,
              abi: KLAYSWAP_V2_FACTORY_ABI,
              functionName: "tokenToPool",
              args: [klayIn, klayOut],
            })) as `0x${string}`;
            if (!poolAddr || poolAddr.toLowerCase() === ZERO_ADDRESS) return null;

            const qFn = async (amt: bigint): Promise<bigint | null> => {
              try {
                const est = (await client.readContract({
                  address: poolAddr,
                  abi: KLAYSWAP_V2_POOL_ABI,
                  functionName: "estimatePos",
                  args: [klayIn, amt],
                })) as bigint;
                return est > 0n ? est : null;
              } catch {
                return null;
              }
            };

            const out = await qFn(atomicAmountIn);
            if (!out) return null;

            return {
              dex: klay.name,
              venue: klay.id,
              hops: 1,
              path: [klayIn, klayOut],
              amountOut: out,
              requote: qFn,
              encodeStep: (amt) => ({
                protocol: 2,
                pool: klay.factory,
                tokenIn: poolTokenIn,
                tokenOut: poolTokenOut,
                data: encodeFunctionData({
                  abi: KLAYSWAP_V2_FACTORY_ABI,
                  functionName: "exchangeKctPos",
                  args: [poolTokenIn, amt, poolTokenOut, 1n, []],
                }),
              }),
            };
          } catch {
            return null;
          }
        })()
      );
    }

    // 4d. Direct V2 Factory Venues (e.g., CapybaraDEX V2, ClaimSwap V2 on Kaia — native ProtocolType.V2 execution)
    for (const v2f of dex.v2FactoryVenues || []) {
      quoteTasks.push(
        (async (): Promise<EvmCandidate | null> => {
          try {
            const pairAddr = (await client.readContract({
              address: v2f.factory,
              abi: V2_FACTORY_ABI,
              functionName: "getPair",
              args: [poolTokenIn, poolTokenOut],
            })) as `0x${string}`;
            if (!pairAddr || pairAddr.toLowerCase() === ZERO_ADDRESS) return null;

            const [token0, reserves] = await Promise.all([
              client.readContract({ address: pairAddr, abi: V2_PAIR_STATE_ABI, functionName: "token0" }) as Promise<`0x${string}`>,
              client.readContract({ address: pairAddr, abi: V2_PAIR_STATE_ABI, functionName: "getReserves" }) as Promise<readonly [bigint, bigint, number]>,
            ]);

            const zeroForOne = poolTokenIn.toLowerCase() === token0.toLowerCase();
            const reserveIn = zeroForOne ? reserves[0] : reserves[1];
            const reserveOut = zeroForOne ? reserves[1] : reserves[0];
            if (!reserveIn || !reserveOut || reserveIn <= 0n || reserveOut <= 0n) return null;

            const feeBps = BigInt(v2f.feeBps ?? 30);
            const quotePair = (amt: bigint): bigint | null => {
              const amtInWithFee = amt * (10000n - feeBps);
              const denom = reserveIn * 10000n + amtInWithFee;
              if (denom <= 0n) return null;
              const out = (amtInWithFee * reserveOut) / denom;
              return out > 0n ? out : null;
            };

            const out = quotePair(atomicAmountIn);
            if (!out) return null;

            return {
              dex: v2f.name,
              venue: v2f.id,
              hops: 1,
              path: [poolTokenIn, poolTokenOut],
              amountOut: out,
              requote: async (amt) => quotePair(amt),
              encodeStep: () => ({
                protocol: 0, // Native ZipZapRouter ProtocolType.V2 (direct pair swap!)
                pool: pairAddr,
                tokenIn: poolTokenIn,
                tokenOut: poolTokenOut,
                data: "0x" as `0x${string}`,
              }),
            };
          } catch {
            return null;
          }
        })()
      );
    }

    // 5. 2-Hop Multi-Hop Routes via Chain Hub Tokens
    const hubs = (dex.hubTokens || []).filter(
      (h) => h.toLowerCase() !== poolTokenIn.toLowerCase() && h.toLowerCase() !== poolTokenOut.toLowerCase()
    );

    for (const hub of hubs) {
      const hubSym = resolveToken(chainId, hub)?.symbol || hub.slice(0, 6);
      const twoHopPath: `0x${string}`[] = [poolTokenIn, hub, poolTokenOut];

      // 5a. V3 2-hop (primary V3 venue + secondary V3 venues on key fee pairs)
      for (const v3 of dex.v3Venues) {
        const midFee = v3.feeTiers?.includes(2500) ? 2500 : 3000;
        const feePairs: Array<[number, number]> = [
          [500, 500],
          [midFee, 500],
          [500, midFee],
          [midFee, midFee],
        ];
        for (const [f1, f2] of feePairs) {
          const packedPath = encodePacked(
            ["address", "uint24", "address", "uint24", "address"],
            [poolTokenIn, f1, hub, f2, poolTokenOut]
          );
          const qFn = async (amt: bigint): Promise<bigint | null> => {
            try {
              const res = await client.readContract({
                address: v3.quoter,
                abi: QUOTER_V2_ABI,
                functionName: "quoteExactInput",
                args: [packedPath, amt],
              });
              const out = (res as readonly [bigint, readonly bigint[], readonly number[], bigint])[0];
              return out > 0n ? out : null;
            } catch {
              return null;
            }
          };
          quoteTasks.push(
            qFn(atomicAmountIn).then((out) =>
              out
                ? {
                    dex: `${v3.name} 2-Hop via ${hubSym} (${f1 / 10000}%+${f2 / 10000}%)`,
                    venue: v3.id,
                    hops: 2,
                    path: twoHopPath,
                    amountOut: out,
                    requote: qFn,
                    encodeStep: (amt, deadline) => ({
                      protocol: 2,
                      pool: v3.router,
                      tokenIn: poolTokenIn,
                      tokenOut: poolTokenOut,
                      data: encodeV3Multi(v3.style, packedPath, amt, deadline),
                    }),
                  }
                : null
            )
          );
        }
      }

      // 5b. V2 2-hop
      for (const v2 of dex.v2Venues) {
        const qFn = quoteV2Path(v2.router, twoHopPath);
        quoteTasks.push(
          qFn(atomicAmountIn).then((out) =>
            out
              ? {
                  dex: `${v2.name} 2-Hop via ${hubSym}`,
                  venue: v2.id,
                  hops: 2,
                  path: twoHopPath,
                  amountOut: out,
                  requote: qFn,
                  encodeStep: (amt, deadline) => ({
                    protocol: 2,
                    pool: v2.router,
                    tokenIn: poolTokenIn,
                    tokenOut: poolTokenOut,
                    data: encodeFunctionData({
                      abi: V2_ROUTER_ABI,
                      functionName: "swapExactTokensForTokens",
                      args: [amt, 0n, twoHopPath, zipZapRouter, deadline],
                    }),
                  }),
                }
              : null
          )
        );
      }

      // 5c. Solidly 2-hop (Aerodrome / Velodrome)
      for (const sol of dex.solidlyVenues || []) {
        const routesArg = [
          { from: poolTokenIn, to: hub, stable: false, factory: sol.factory },
          { from: hub, to: poolTokenOut, stable: false, factory: sol.factory },
        ];
        const qFn = async (amt: bigint): Promise<bigint | null> => {
          try {
            const amounts = (await client.readContract({
              address: sol.router,
              abi: AERODROME_ROUTER_ABI,
              functionName: "getAmountsOut",
              args: [amt, routesArg],
            })) as readonly bigint[];
            const out = amounts[amounts.length - 1];
            return out && out > 0n ? out : null;
          } catch {
            return null;
          }
        };
        quoteTasks.push(
          qFn(atomicAmountIn).then((out) =>
            out
              ? {
                  dex: `${sol.name} 2-Hop via ${hubSym}`,
                  venue: sol.id,
                  hops: 2,
                  path: twoHopPath,
                  amountOut: out,
                  requote: qFn,
                  encodeStep: (amt, deadline) => ({
                    protocol: 2,
                    pool: sol.router,
                    tokenIn: poolTokenIn,
                    tokenOut: poolTokenOut,
                    data: encodeFunctionData({
                      abi: AERODROME_ROUTER_ABI,
                      functionName: "swapExactTokensForTokens",
                      args: [amt, 0n, routesArg, zipZapRouter, deadline],
                    }),
                  }),
                }
              : null
          )
        );
      }

      // 5d. Camelot V2 2-hop
      for (const cam of dex.camelotVenues || []) {
        const qFn = quoteV2Path(cam.router, twoHopPath);
        quoteTasks.push(
          qFn(atomicAmountIn).then((out) =>
            out
              ? {
                  dex: `${cam.name} 2-Hop via ${hubSym}`,
                  venue: cam.id,
                  hops: 2,
                  path: twoHopPath,
                  amountOut: out,
                  requote: qFn,
                  encodeStep: (amt, deadline) => ({
                    protocol: 2,
                    pool: cam.router,
                    tokenIn: poolTokenIn,
                    tokenOut: poolTokenOut,
                    data: encodeFunctionData({
                      abi: CAMELOT_V2_ROUTER_ABI,
                      functionName: "swapExactTokensForTokensSupportingFeeOnTransferTokens",
                      args: [amt, 0n, twoHopPath, zipZapRouter, ZERO_ADDRESS, deadline],
                    }),
                  }),
                }
              : null
          )
        );
      }
    }

    const candidates = (await Promise.all(quoteTasks))
      .filter((r): r is EvmCandidate => r !== null)
      .sort((a, b) => (b.amountOut > a.amountOut ? 1 : b.amountOut < a.amountOut ? -1 : 0));

    if (candidates.length === 0) {
      throw new Error(`No on-chain liquidity found on ${chain.name} for ${poolTokenIn} -> ${poolTokenOut}`);
    }

    const bestSingle = candidates[0];
    const secondVenue = candidates.find((c) => c.venue !== bestSingle.venue);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);

    let estimatedOutput = bestSingle.amountOut;
    let isSplitRoute = false;
    let bestDex = bestSingle.dex;
    let routes = [
      {
        shareBps: 10000,
        label: `100% ${bestSingle.dex}`,
        expectedOutput: bestSingle.amountOut.toString(),
        steps: [bestSingle.encodeStep(atomicAmountIn, deadline)],
      },
    ];

    // Check if a 60/40 cross-venue split beats the best single route
    if (secondVenue && atomicAmountIn >= 10000n) {
      const amt1 = (atomicAmountIn * 6000n) / 10000n;
      const amt2 = atomicAmountIn - amt1;
      const [out1, out2] = await Promise.all([bestSingle.requote(amt1), secondVenue.requote(amt2)]);
      if (out1 && out2 && out1 + out2 > estimatedOutput) {
        estimatedOutput = out1 + out2;
        isSplitRoute = true;
        bestDex = `Split: 60% ${bestSingle.dex} + 40% ${secondVenue.dex}`;
        routes = [
          {
            shareBps: 6000,
            label: `60% ${bestSingle.dex}`,
            expectedOutput: out1.toString(),
            steps: [bestSingle.encodeStep(amt1, deadline)],
          },
          {
            shareBps: 4000,
            label: `40% ${secondVenue.dex}`,
            expectedOutput: out2.toString(),
            steps: [secondVenue.encodeStep(amt2, deadline)],
          },
        ];
      }
    }

    let minOutput = (estimatedOutput * BigInt(10000 - slippageToleranceBps)) / 10000n;
    if (minOutput === 0n && estimatedOutput > 0n) minOutput = 1n;

    return {
      success: true,
      chainId,
      chainName: chain.name,
      vm: "evm" as const,
      routerAddress: chain.routerAddress || null,
      routerDeployed: Boolean(chain.routerAddress),
      bestDex,
      isSplitRoute,
      hops: bestSingle.hops,
      tokenIn: {
        address: isNativeIn ? ZERO_ADDRESS : poolTokenIn,
        symbol: tokenInInfo?.symbol || (isNativeIn ? chain.nativeCurrency.symbol : "ERC20"),
        decimals: inDecimals,
        isNative: isNativeIn,
      },
      tokenOut: {
        address: isNativeOut ? ZERO_ADDRESS : poolTokenOut,
        symbol: tokenOutInfo?.symbol || (isNativeOut ? chain.nativeCurrency.symbol : "ERC20"),
        decimals: outDecimals,
        isNative: isNativeOut,
      },
      amountIn: atomicAmountIn.toString(),
      formattedAmountIn: formatUnits(atomicAmountIn, inDecimals),
      quotedExpectedOutput: estimatedOutput.toString(),
      formattedExpectedOutput: formatUnits(estimatedOutput, outDecimals),
      minOutputAmount: minOutput.toString(),
      formattedMinOutput: formatUnits(minOutput, outDecimals),
      slippageToleranceBps,
      recipient: recipient || ZERO_ADDRESS,
      candidates: candidates.slice(0, 12).map((c) => ({
        dex: c.dex,
        venue: c.venue,
        hops: c.hops,
        feeTier: c.feeTier,
        path: c.path,
        amountOut: c.amountOut.toString(),
        formattedOut: formatUnits(c.amountOut, outDecimals),
      })),
      routes,
    };
  }

  public async buildSwapTx(params: BuildSwapTxParams) {
    const chain = this.getChain(params.chainId);

    if (chain.vm === "solana") {
      if (!params.rawJupiterQuote) {
        throw new Error("Missing 'rawJupiterQuote'. Call getQuote() first.");
      }
      const { baseUrl, headers } = this.getJupiterConfig();
      const res = await fetch(`${baseUrl}/swap`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          quoteResponse: params.rawJupiterQuote,
          userPublicKey: params.userAddress,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: "auto",
        }),
      });
      const data: any = await res.json();
      if (!res.ok || data.error) {
        throw new Error(`Failed to build Solana swap tx: ${data.error || res.statusText}`);
      }
      return {
        success: true,
        vm: "solana" as const,
        chainId: 101,
        userPublicKey: params.userAddress,
        serializedTransaction: data.swapTransaction as string,
        lastValidBlockHeight: data.lastValidBlockHeight,
        prioritizationFeeLamports: data.prioritizationFeeLamports,
      };
    }

    if (!chain.routerAddress) throw new Error(`No ZipZapRouter deployed on chain ${params.chainId}`);
    if (!isAddress(params.userAddress)) throw new Error(`Invalid EVM userAddress: ${params.userAddress}`);

    const tokenInInfo = resolveToken(params.chainId, params.tokenIn);
    const tokenOutInfo = resolveToken(params.chainId, params.tokenOut);
    const isNativeIn =
      tokenInInfo?.isNative === true ||
      params.tokenIn.trim().toLowerCase() === ZERO_ADDRESS ||
      params.tokenIn.trim().toLowerCase() === "native";
    const isNativeOut =
      tokenOutInfo?.isNative === true ||
      params.tokenOut.trim().toLowerCase() === ZERO_ADDRESS ||
      params.tokenOut.trim().toLowerCase() === "native";

    const tokenInAddr = (isNativeIn ? ZERO_ADDRESS : tokenInInfo?.address || params.tokenIn) as `0x${string}`;
    const tokenOutAddr = (isNativeOut ? ZERO_ADDRESS : tokenOutInfo?.address || params.tokenOut) as `0x${string}`;
    const recipientAddr = (params.recipient || params.userAddress) as `0x${string}`;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + (params.deadlineSeconds || 1200));

    let atomicAmountIn = BigInt(params.amountIn);
    let quotedExpectedOutput = params.quotedExpectedOutput ? BigInt(params.quotedExpectedOutput) : 0n;
    let minOutputAmount = params.minOutputAmount ? BigInt(params.minOutputAmount) : 0n;
    let resolvedRoutes = params.routes;

    if (!resolvedRoutes || resolvedRoutes.length === 0 || quotedExpectedOutput === 0n) {
      const liveQuote: any = await this.getQuote({
        chainId: params.chainId,
        tokenIn: params.tokenIn,
        tokenOut: params.tokenOut,
        amountIn: params.amountIn,
        recipient: recipientAddr,
      });
      atomicAmountIn = BigInt(liveQuote.amountIn);
      quotedExpectedOutput = params.quotedExpectedOutput
        ? BigInt(params.quotedExpectedOutput)
        : BigInt(liveQuote.quotedExpectedOutput);
      minOutputAmount = params.minOutputAmount
        ? BigInt(params.minOutputAmount)
        : BigInt(liveQuote.minOutputAmount);
      resolvedRoutes = liveQuote.routes;
    } else if (minOutputAmount === 0n) {
      minOutputAmount = (quotedExpectedOutput * 9950n) / 10000n;
      if (minOutputAmount === 0n && quotedExpectedOutput > 0n) minOutputAmount = 1n;
    }

    const routes = (resolvedRoutes || []).map((r: any) => ({
      shareBps: BigInt(r.shareBps || 10000),
      steps: (r.steps || []).map((s: any) => ({
        protocol: Number(s.protocol ?? 2),
        pool: s.pool as `0x${string}`,
        tokenIn: s.tokenIn as `0x${string}`,
        tokenOut: s.tokenOut as `0x${string}`,
        data: (s.data || "0x") as `0x${string}`,
      })),
    }));

    const calldata = encodeFunctionData({
      abi: ZIPZAP_ROUTER_ABI,
      functionName: "swap",
      args: [
        {
          tokenIn: tokenInAddr,
          tokenOut: tokenOutAddr,
          amountIn: atomicAmountIn,
          minOutputAmount,
          quotedExpectedOutput,
          recipient: recipientAddr,
          deadline,
          routes,
        },
      ],
    });

    let approvalRequired = false;
    let currentAllowance = "0";
    let approvalTransaction = null;

    if (!isNativeIn) {
      try {
        const client = this.getEvmClient(chain);
        const allowance = (await client.readContract({
          address: tokenInAddr,
          abi: ERC20_ABI,
          functionName: "allowance",
          args: [params.userAddress as `0x${string}`, chain.routerAddress],
        })) as bigint;
        currentAllowance = allowance.toString();
        approvalRequired = allowance < atomicAmountIn;
      } catch {
        approvalRequired = true;
      }

      if (approvalRequired) {
        approvalTransaction = {
          to: tokenInAddr,
          data: encodeFunctionData({
            abi: ERC20_ABI,
            functionName: "approve",
            args: [chain.routerAddress, atomicAmountIn],
          }),
          value: "0x0",
          chainId: params.chainId,
        };
      }
    }

    return {
      success: true,
      vm: "evm" as const,
      chainId: params.chainId,
      chainName: chain.name,
      routerAddress: chain.routerAddress,
      transaction: {
        from: params.userAddress,
        to: chain.routerAddress,
        data: calldata,
        value: isNativeIn ? `0x${atomicAmountIn.toString(16)}` : "0x0",
        chainId: params.chainId,
      },
      currentAllowance,
      approvalRequired,
      approvalTransaction,
    };
  }

  public async simulateSwap(params: SimulateSwapParams) {
    const chain = this.getChain(params.chainId);

    if (chain.vm === "solana") {
      if (!params.serializedSolanaTx) {
        throw new Error("Missing 'serializedSolanaTx' for Solana simulation.");
      }
      const connection = new Connection(chain.rpcUrl, "confirmed");
      const tx = VersionedTransaction.deserialize(Buffer.from(params.serializedSolanaTx, "base64"));
      const sim = await connection.simulateTransaction(tx, { sigVerify: false });
      return {
        success: sim.value.err === null,
        vm: "solana" as const,
        chainId: 101,
        error: sim.value.err,
        unitsConsumed: sim.value.unitsConsumed ?? null,
        logs: (sim.value.logs || []).slice(-15),
      };
    }

    if (!params.from || !isAddress(params.from)) throw new Error("Valid EVM 'from' address is required.");
    if (!params.to || !isAddress(params.to)) throw new Error("Valid EVM 'to' router address is required.");
    if (!params.data || !isHex(params.data)) throw new Error("Valid hex 'data' calldata is required.");

    const client = this.getEvmClient(chain);
    const txValue = params.value ? BigInt(params.value) : 0n;

    try {
      const [callResult, gasEstimate, gasPrice] = await Promise.all([
        client.call({
          account: params.from as `0x${string}`,
          to: params.to as `0x${string}`,
          data: params.data as `0x${string}`,
          value: txValue,
        }),
        client.estimateGas({
          account: params.from as `0x${string}`,
          to: params.to as `0x${string}`,
          data: params.data as `0x${string}`,
          value: txValue,
        }),
        client.getGasPrice().catch(() => 0n),
      ]);

      return {
        success: true,
        vm: "evm" as const,
        chainId: chain.chainId,
        willRevert: false,
        returnData: callResult.data || "0x",
        gasEstimate: gasEstimate.toString(),
        gasPriceWei: gasPrice.toString(),
        estimatedGasCostNative: formatEther(gasEstimate * gasPrice),
        nativeSymbol: chain.nativeCurrency.symbol,
      };
    } catch (err: any) {
      return {
        success: false,
        vm: "evm" as const,
        chainId: chain.chainId,
        willRevert: true,
        revertReason: err?.shortMessage || err?.message || "Execution reverted",
      };
    }
  }

  public async getTxStatus(params: { chainId: number; txHash: string }) {
    const chain = this.getChain(params.chainId);

    if (chain.vm === "solana") {
      const connection = new Connection(chain.rpcUrl, "confirmed");
      const res = await connection.getSignatureStatuses([params.txHash], { searchTransactionHistory: true });
      const st = res.value[0];
      if (!st) {
        return {
          found: false,
          vm: "solana" as const,
          chainId: 101,
          txHash: params.txHash,
          status: "not_found_or_pending",
          explorerUrl: `${chain.explorerUrl}/tx/${params.txHash}`,
        };
      }
      return {
        found: true,
        vm: "solana" as const,
        chainId: 101,
        txHash: params.txHash,
        status: st.err ? "failed" : st.confirmationStatus || "confirmed",
        slot: st.slot,
        confirmations: st.confirmations,
        error: st.err,
        explorerUrl: `${chain.explorerUrl}/tx/${params.txHash}`,
      };
    }

    if (!isHex(params.txHash)) throw new Error(`Invalid EVM txHash: ${params.txHash}`);
    const client = this.getEvmClient(chain);
    try {
      const receipt = await client.getTransactionReceipt({ hash: params.txHash as `0x${string}` });
      let swapExecuted: Record<string, any> | null = null;
      for (const log of receipt.logs) {
        if (chain.routerAddress && log.address.toLowerCase() === chain.routerAddress.toLowerCase()) {
          try {
            const decoded: any = decodeEventLog({
              abi: ZIPZAP_ROUTER_ABI,
              data: log.data,
              topics: log.topics,
            });
            if (decoded.eventName === "SwapExecuted") {
              swapExecuted = {
                sender: decoded.args.sender,
                recipient: decoded.args.recipient,
                tokenIn: decoded.args.tokenIn,
                tokenOut: decoded.args.tokenOut,
                amountIn: decoded.args.amountIn.toString(),
                finalUserOutput: decoded.args.finalUserOutput.toString(),
                feeCharged: decoded.args.feeCharged.toString(),
                isSurplus: decoded.args.isSurplus,
              };
              break;
            }
          } catch {
            // ignore non-matching logs
          }
        }
      }
      return {
        found: true,
        vm: "evm" as const,
        chainId: chain.chainId,
        txHash: params.txHash,
        status: receipt.status,
        blockNumber: receipt.blockNumber.toString(),
        gasUsed: receipt.gasUsed.toString(),
        swapExecuted,
        explorerUrl: `${chain.explorerUrl}/tx/${params.txHash}`,
      };
    } catch {
      return {
        found: false,
        vm: "evm" as const,
        chainId: chain.chainId,
        txHash: params.txHash,
        status: "pending_or_not_found",
        explorerUrl: `${chain.explorerUrl}/tx/${params.txHash}`,
      };
    }
  }

  private async fetchWithTimeout(url: string, init?: RequestInit, ms = 9000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      return await fetch(url, { ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Dynamically discovers all currently active bridge chains across LI.FI, Relay,
   * deBridge DLN, and Across. Automatically picks up newly added chains and drops
   * deprecated ones with a 10-minute in-memory cache.
   */
  public async getSupportedBridgeChains(options?: { forceRefresh?: boolean }): Promise<DynamicBridgeChain[]> {
    const now = Date.now();
    if (
      !options?.forceRefresh &&
      this.bridgeChainsCache &&
      now - this.bridgeChainsCache.fetchedAt < ZipZapClient.BRIDGE_CHAINS_TTL_MS
    ) {
      return this.bridgeChainsCache.chains;
    }

    const TESTNET_NAME_RE = /\b(testnet|sepolia|goerli|holesky|amoy|mumbai|devnet|fuji|bartio|alfajores|chapel)\b/i;
    const EXCLUDED_CHAIN_IDS = new Set<number>([
      1337,       // Hyperliquid L1 synthetic (real HyperEVM is 999)
      2337,       // Lighter synthetic
      3586256,    // Lighter synthetic
      728126428,  // TRON (non-EVM)
      84532,      // Base Sepolia
      421614,     // Arbitrum Sepolia
      11155111,   // Ethereum Sepolia
      11155420,   // OP Sepolia
      5042002,    // Arc Testnet
      80002,      // Polygon Amoy
      97,         // BSC Testnet
      1001,       // Kaia Kairos Testnet
      4663,       // Robinhood Chain (non-standard/restricted)
      5042,       // Arc (pre-mainnet/restricted)
      988,        // Stable
      99901,      // Elysium
    ]);
    // Reputable established mainnets that may currently be covered by 1 bridge provider
    const TRUSTED_SINGLE_BRIDGE_MAINNETS = new Set<number>([
      8217,     // Kaia Mainnet
      14,       // Flare
      30,       // Rootstock
      169,      // Manta Pacific
      252,      // Fraxtal
      288,      // Boba Network
      1329,     // Sei
      13371,    // Immutable zkEVM
      42170,    // Arbitrum Nova
      48900,    // Zircuit
      60808,    // BOB
      7777777,  // Zora
    ]);

    const byId = new Map<number, DynamicBridgeChain>();

    const upsert = (
      chainId: number,
      bridge: BridgeAggregatorName,
      meta: { name?: string; vm?: "evm" | "solana"; nativeSymbol?: string; nativeDecimals?: number; logoUri?: string }
    ) => {
      if (!Number.isFinite(chainId) || chainId <= 0) return;
      if (EXCLUDED_CHAIN_IDS.has(chainId)) return;
      if (meta.name && TESTNET_NAME_RE.test(meta.name)) return;
      const existing = byId.get(chainId);
      const curated = SUPPORTED_CHAINS[chainId];
      if (existing) {
        if (!existing.bridges.includes(bridge)) existing.bridges.push(bridge);
        if (!existing.logoUri && meta.logoUri) existing.logoUri = meta.logoUri;
        return;
      }
      byId.set(chainId, {
        chainId,
        name: curated?.name || meta.name || `Chain ${chainId}`,
        vm: curated?.vm || meta.vm || (chainId === 101 ? "solana" : "evm"),
        nativeSymbol: curated?.nativeCurrency.symbol || meta.nativeSymbol || (chainId === 101 ? "SOL" : "ETH"),
        nativeDecimals: curated?.nativeCurrency.decimals ?? meta.nativeDecimals ?? (chainId === 101 ? 9 : 18),
        logoUri: meta.logoUri,
        bridges: [bridge],
      });
    };

    const lifiHeaders: Record<string, string> = {};
    if (this.lifiApiKey) lifiHeaders["x-lifi-api-key"] = this.lifiApiKey;

    await Promise.allSettled([
      // 1. LI.FI (mainnet only)
      (async () => {
        const res = await this.fetchWithTimeout("https://li.quest/v1/chains?chainTypes=EVM,SVM", { headers: lifiHeaders }, 8000);
        const data: any = await res.json();
        if (!res.ok || !Array.isArray(data?.chains)) return;
        for (const c of data.chains) {
          if (c.mainnet !== true) continue;
          const isSol = c.chainType === "SVM" || Number(c.id) === 1151111081099710;
          const id = isSol ? 101 : Number(c.id);
          upsert(id, "LI.FI", {
            name: c.name,
            vm: isSol ? "solana" : "evm",
            nativeSymbol: c.nativeToken?.symbol || c.coin,
            nativeDecimals: typeof c.nativeToken?.decimals === "number" ? c.nativeToken.decimals : isSol ? 9 : 18,
            logoUri: c.logoURI,
          });
        }
      })(),
      // 2. Relay (mainnet only)
      (async () => {
        const res = await this.fetchWithTimeout("https://api.relay.link/chains", undefined, 8000);
        const data: any = await res.json();
        if (!res.ok || !Array.isArray(data?.chains)) return;
        for (const c of data.chains) {
          if (c.disabled || c.isTestnet) continue;
          const isSol = Number(c.id) === 792703809;
          if (!isSol && c.vmType && c.vmType !== "evm") continue;
          const id = isSol ? 101 : Number(c.id);
          upsert(id, "Relay", {
            name: c.displayName || c.name,
            vm: isSol ? "solana" : "evm",
            nativeSymbol: c.currency?.symbol,
            nativeDecimals: typeof c.currency?.decimals === "number" ? c.currency.decimals : isSol ? 9 : 18,
            logoUri: c.iconUrl,
          });
        }
      })(),
      // 3. deBridge DLN
      (async () => {
        const res = await this.fetchWithTimeout("https://dln.debridge.finance/v1.0/supported-chains-info", undefined, 8000);
        const data: any = await res.json();
        if (!res.ok || !Array.isArray(data?.chains)) return;
        for (const c of data.chains) {
          const rawId = Number(c.chainId);
          const isSol = rawId === 7565164;
          const id = isSol ? 101 : Number(c.originalChainId || rawId);
          if (!isSol && id > 10_000_000) continue; // skip non-EVM synthetic IDs other than Solana
          upsert(id, "deBridge DLN", {
            name: c.chainName,
            vm: isSol ? "solana" : "evm",
          });
        }
      })(),
      // 4. Across
      (async () => {
        const res = await this.fetchWithTimeout("https://app.across.to/api/swap/chains", undefined, 8000);
        const data: any = await res.json();
        const list = Array.isArray(data) ? data : data?.chains;
        if (!res.ok || !Array.isArray(list)) return;
        for (const c of list) {
          const rawId = Number(c.chainId ?? c.id);
          const isSol = rawId === 34268394551451;
          if (isSol) continue; // Across integration currently routes EVM <-> EVM
          upsert(rawId, "Across", {
            name: c.name,
            vm: "evm",
            logoUri: c.logoUrl,
          });
        }
      })(),
    ]);

    // Keep only established mainnets: 2+ independent bridges OR curated core/trusted mainnet
    const chains = Array.from(byId.values())
      .filter(
        (c) =>
          c.bridges.length >= 2 ||
          Boolean(SUPPORTED_CHAINS[c.chainId]) ||
          TRUSTED_SINGLE_BRIDGE_MAINNETS.has(c.chainId)
      )
      .sort((a, b) => {
        if (b.bridges.length !== a.bridges.length) return b.bridges.length - a.bridges.length;
        return a.chainId - b.chainId;
      });

    if (chains.length > 0) {
      this.bridgeChainsCache = { fetchedAt: now, chains };
    }
    return chains;
  }

  /**
   * Returns verified tokens (native + stables + blue-chips + verified ERC-20/SPL) with
   * CoinGecko / TrustWallet / DeBank logoURIs for ANY of the 50+ supported mainnets.
   * Cached per chain for 10 minutes.
   */
  public async getBridgeTokens(
    chainId: number,
    options?: { search?: string; limit?: number; forceRefresh?: boolean }
  ): Promise<VerifiedBridgeToken[]> {
    const now = Date.now();
    const cached = this.bridgeTokensCache.get(chainId);
    let list: VerifiedBridgeToken[] = [];

    if (!options?.forceRefresh && cached && now - cached.fetchedAt < ZipZapClient.BRIDGE_CHAINS_TTL_MS) {
      list = cached.tokens;
    } else {
      const byAddr = new Map<string, VerifiedBridgeToken>();
      const SOL_NATIVE_MINT = "So11111111111111111111111111111111111111112";
      const SOL_SYSTEM_ADDR = "11111111111111111111111111111111";

      const addToken = (tok: VerifiedBridgeToken) => {
        const key = tok.address.toLowerCase();
        const existing = byAddr.get(key);
        if (existing) {
          if (!existing.logoURI && tok.logoURI) existing.logoURI = tok.logoURI;
          if (!existing.priceUsd && tok.priceUsd) existing.priceUsd = tok.priceUsd;
          return;
        }
        byAddr.set(key, tok);
      };

      // 1. Seed curated static tokens (for the 8 core chains)
      for (const t of CHAIN_TOKENS[chainId] || []) {
        addToken({ ...t, verified: true });
      }

      // 2. Live verified tokens with CoinGecko / TrustWallet / DeBank logos from LI.FI
      const lifiChainId = chainId === 101 ? "1151111081099710" : String(chainId);
      const lifiHeaders: Record<string, string> = {};
      if (this.lifiApiKey) lifiHeaders["x-lifi-api-key"] = this.lifiApiKey;

      try {
        const res = await this.fetchWithTimeout(
          `https://li.quest/v1/tokens?chains=${lifiChainId}`,
          { headers: lifiHeaders },
          8000
        );
        const data: any = await res.json();
        const rawList = data?.tokens?.[lifiChainId];
        if (res.ok && Array.isArray(rawList)) {
          for (const t of rawList) {
            if (!t?.address || !t?.symbol || typeof t.decimals !== "number") continue;
            const addr =
              chainId === 101 && t.address === SOL_SYSTEM_ADDR ? SOL_NATIVE_MINT : String(t.address);
            const isNative =
              addr.toLowerCase() === ZERO_ADDRESS ||
              (chainId === 101 && addr === SOL_NATIVE_MINT);
            addToken({
              symbol: String(t.symbol),
              name: String(t.name || t.symbol),
              address: addr,
              decimals: t.decimals,
              isNative,
              logoURI: typeof t.logoURI === "string" ? t.logoURI : undefined,
              priceUsd: typeof t.priceUSD === "string" ? t.priceUSD : undefined,
              verified: true,
            });
          }
        }
      } catch {
        // ignore and fall back to Relay / chain native
      }

      // 3. Fallback for Relay-only mainnets (e.g. Manta Pacific, Zircuit, BOB, Zora)
      if (byAddr.size === 0) {
        try {
          const relayChainId = chainId === 101 ? 792703809 : chainId;
          const res = await this.fetchWithTimeout(
            "https://api.relay.link/currencies/v2",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                defaultList: true,
                chainIds: [relayChainId],
                limit: 30,
              }),
            },
            8000
          );
          const data: any = await res.json();
          if (res.ok && Array.isArray(data)) {
            for (const t of data) {
              if (!t?.address || !t?.symbol || typeof t.decimals !== "number") continue;
              const isNative = String(t.address).toLowerCase() === ZERO_ADDRESS;
              addToken({
                symbol: String(t.symbol),
                name: String(t.name || t.symbol),
                address: String(t.address),
                decimals: t.decimals,
                isNative,
                logoURI: typeof t.metadata?.logoURI === "string" ? t.metadata.logoURI : undefined,
                verified: Boolean(t.metadata?.verified ?? true),
              });
            }
          }
        } catch {
          // ignore
        }
      }

      // 4. Always ensure the chain's native gas token is present
      const chainMeta = await this.resolveBridgeChain(chainId);
      const nativeAddr = chainMeta.vm === "solana" ? SOL_NATIVE_MINT : ZERO_ADDRESS;
      if (!byAddr.has(nativeAddr.toLowerCase())) {
        addToken({
          symbol: chainMeta.nativeSymbol,
          name: `${chainMeta.name} Native`,
          address: nativeAddr,
          decimals: chainMeta.nativeDecimals,
          isNative: true,
          verified: true,
        });
      }

      const priorityRank = (t: VerifiedBridgeToken): number => {
        if (t.isNative) return 0;
        const sym = t.symbol.toUpperCase();
        if (sym === "USDC" || sym === "USDC.E") return 1;
        if (sym === "USDT" || sym === "USD₮" || sym === "USDT0") return 2;
        if (sym === "WETH" || sym === "ETH") return 3;
        if (sym === "WBTC" || sym === "CBBTC" || sym === "BTCB") return 4;
        if (sym === "DAI" || sym === "USDS") return 5;
        if (t.logoURI && t.priceUsd && Number(t.priceUsd) > 0) return 10;
        if (t.logoURI) return 20;
        return 30;
      };

      list = Array.from(byAddr.values()).sort((a, b) => {
        const diff = priorityRank(a) - priorityRank(b);
        if (diff !== 0) return diff;
        return a.symbol.localeCompare(b.symbol);
      });

      this.bridgeTokensCache.set(chainId, { fetchedAt: now, tokens: list });
    }

    let filtered = list;
    if (options?.search && options.search.trim()) {
      const q = options.search.trim().toLowerCase();
      filtered = list.filter(
        (t) =>
          t.symbol.toLowerCase().includes(q) ||
          t.name.toLowerCase().includes(q) ||
          t.address.toLowerCase() === q
      );
    }

    const limit = options?.limit ?? 50;
    return filtered.slice(0, Math.max(1, limit));
  }

  private async resolveBridgeChain(chainId: number): Promise<{
    chainId: number;
    name: string;
    vm: "evm" | "solana";
    nativeSymbol: string;
    nativeDecimals: number;
  }> {
    const curated = SUPPORTED_CHAINS[chainId];
    if (curated) {
      return {
        chainId: curated.chainId,
        name: curated.name,
        vm: curated.vm,
        nativeSymbol: curated.nativeCurrency.symbol,
        nativeDecimals: curated.nativeCurrency.decimals,
      };
    }

    try {
      const dynamic = await this.getSupportedBridgeChains();
      const found = dynamic.find((c) => c.chainId === chainId);
      if (found) {
        return {
          chainId: found.chainId,
          name: found.name,
          vm: found.vm,
          nativeSymbol: found.nativeSymbol,
          nativeDecimals: found.nativeDecimals,
        };
      }
    } catch {
      // fall through to generic open EVM fallback
    }

    return {
      chainId,
      name: chainId === 101 ? "Solana Mainnet" : `Chain ${chainId}`,
      vm: chainId === 101 ? "solana" : "evm",
      nativeSymbol: chainId === 101 ? "SOL" : "ETH",
      nativeDecimals: chainId === 101 ? 9 : 18,
    };
  }

  private async quoteDirectBridge(params: CrossChainQuoteParams) {
    const [srcChain, dstChain] = await Promise.all([
      this.resolveBridgeChain(params.sourceChainId),
      this.resolveBridgeChain(params.destinationChainId),
    ]);

    const SOL_NATIVE_MINT = "So11111111111111111111111111111111111111112";
    const SOL_SYSTEM_ADDR = "11111111111111111111111111111111";

    const resolveBridgeToken = (
      chain: { chainId: number; vm: "evm" | "solana"; nativeSymbol: string; nativeDecimals: number },
      token: string,
      explicitDecimals?: number
    ) => {
      const known = resolveToken(chain.chainId, token);
      if (known) {
        return {
          address: known.address,
          symbol: known.symbol,
          decimals: explicitDecimals ?? known.decimals,
        };
      }
      const upper = token.trim().toUpperCase();
      if (upper === "NATIVE" || upper === chain.nativeSymbol.toUpperCase()) {
        return {
          address: chain.vm === "solana" ? SOL_NATIVE_MINT : ZERO_ADDRESS,
          symbol: chain.nativeSymbol,
          decimals: explicitDecimals ?? chain.nativeDecimals,
        };
      }
      return {
        address: token.trim(),
        symbol: token.trim(),
        decimals: explicitDecimals ?? (chain.vm === "solana" ? 9 : 18),
      };
    };

    const tokenInResolved = resolveBridgeToken(srcChain, params.tokenIn, params.tokenInDecimals);
    const tokenOutResolved = resolveBridgeToken(dstChain, params.tokenOut, params.tokenOutDecimals);
    const fromToken = tokenInResolved.address;
    const toToken = tokenOutResolved.address;
    const fromDecimals = tokenInResolved.decimals;
    const fallbackToDecimals = tokenOutResolved.decimals;
    const rawAmount = parseAtomicAmount(params.amountIn, fromDecimals, params.amountMode);

    const defaultEvmAddr = "0x6Bc5569f6cfa6c6F947B72a39818f8CE5900158F";
    const defaultSolAddr = "2QRMVxEMSCuLTgpbWtdrHDZAZ59eWFifErGDPuSsXydt";
    const fromAddress = params.fromAddress || (srcChain.vm === "solana" ? defaultSolAddr : defaultEvmAddr);
    const toAddress =
      params.toAddress ||
      (dstChain.vm === srcChain.vm ? fromAddress : dstChain.vm === "solana" ? defaultSolAddr : defaultEvmAddr);

    const formatDuration = (sec: number): string => {
      const s = Math.max(1, Math.round(sec));
      if (s < 60) return `~${s}s`;
      const mins = Math.floor(s / 60);
      const rem = s % 60;
      return rem > 0 ? `~${mins}m ${rem}s` : `~${mins}m`;
    };

    const bridgeFeeBps = PROTOCOL_BRIDGE_FEE.feeBps;

    // 1. LI.FI (65+ chains: EVM & Solana)
    const lifiTask = (async (): Promise<BridgeCandidate | null> => {
      try {
        const lifiFromChain = params.sourceChainId === 101 ? "1151111081099710" : String(params.sourceChainId);
        const lifiToChain = params.destinationChainId === 101 ? "1151111081099710" : String(params.destinationChainId);
        const lifiFromToken =
          params.sourceChainId === 101 && fromToken === SOL_NATIVE_MINT ? SOL_SYSTEM_ADDR : fromToken;
        const lifiToToken =
          params.destinationChainId === 101 && toToken === SOL_NATIVE_MINT ? SOL_SYSTEM_ADDR : toToken;

        const query = new URLSearchParams({
          fromChain: lifiFromChain,
          toChain: lifiToChain,
          fromToken: lifiFromToken,
          toToken: lifiToToken,
          fromAmount: rawAmount,
          fromAddress,
          toAddress,
          integrator: PROTOCOL_BRIDGE_FEE.lifiIntegrator,
          fee: (bridgeFeeBps / 10000).toString(),
        });
        const lifiHeaders: Record<string, string> = {};
        if (this.lifiApiKey) {
          lifiHeaders["x-lifi-api-key"] = this.lifiApiKey;
        }
        const res = await this.fetchWithTimeout(`https://li.quest/v1/quote?${query.toString()}`, {
          headers: lifiHeaders,
        });
        const data: any = await res.json();
        if (!res.ok || !data?.estimate?.toAmount) return null;
        const toAmount = String(data.estimate.toAmount);
        if (BigInt(toAmount) <= 0n) return null;
        const outDec =
          typeof data?.action?.toToken?.decimals === "number" ? data.action.toToken.decimals : fallbackToDecimals;
        const durationSec = Number(data.estimate.executionDuration || 30);
        return {
          aggregator: "LI.FI",
          bridgeProvider: data.toolDetails?.name || data.tool || "LI.FI",
          estimatedOutput: toAmount,
          formattedEstimatedOutput: formatUnits(BigInt(toAmount), outDec),
          minOutputAmount: String(data.estimate.toAmountMin || toAmount),
          estimatedDurationSeconds: durationSec,
          estimatedDurationText: formatDuration(durationSec),
          outputDecimals: outDec,
          approvalAddress: data.estimate.approvalAddress,
          transactionRequest: data.transactionRequest || null,
        };
      } catch {
        return null;
      }
    })();

    // 2. Relay (58+ chains: 1-second intent fills across EVM & Solana)
    const relayTask = (async (): Promise<BridgeCandidate | null> => {
      try {
        const relayFromChain = params.sourceChainId === 101 ? 792703809 : params.sourceChainId;
        const relayToChain = params.destinationChainId === 101 ? 792703809 : params.destinationChainId;
        const relayFromToken =
          params.sourceChainId === 101 && fromToken === SOL_NATIVE_MINT ? SOL_SYSTEM_ADDR : fromToken;
        const relayToToken =
          params.destinationChainId === 101 && toToken === SOL_NATIVE_MINT ? SOL_SYSTEM_ADDR : toToken;

        const relayPayload: Record<string, any> = {
          user: fromAddress,
          recipient: toAddress,
          originChainId: relayFromChain,
          destinationChainId: relayToChain,
          originCurrency: relayFromToken,
          destinationCurrency: relayToToken,
          amount: rawAmount,
          tradeType: "EXACT_INPUT",
          appFees: [
            {
              recipient: PROTOCOL_BRIDGE_FEE.evmRecipient,
              fee: String(bridgeFeeBps),
            },
          ],
        };

        const res = await this.fetchWithTimeout("https://api.relay.link/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(relayPayload),
        });
        const data: any = await res.json();
        const outAmt = data?.details?.currencyOut?.amount;
        if (!res.ok || !outAmt || BigInt(outAmt) <= 0n) return null;
        const outDec =
          typeof data?.details?.currencyOut?.currency?.decimals === "number"
            ? data.details.currencyOut.currency.decimals
            : fallbackToDecimals;
        const durationSec = Number(data?.details?.timeEstimate || 2);
        const firstStepTx = data?.steps?.[0]?.items?.[0]?.data || null;
        return {
          aggregator: "Relay",
          bridgeProvider: "Relay Intent Bridge",
          estimatedOutput: String(outAmt),
          formattedEstimatedOutput: formatUnits(BigInt(outAmt), outDec),
          minOutputAmount: String(data?.details?.currencyOut?.minimumAmount || outAmt),
          estimatedDurationSeconds: durationSec,
          estimatedDurationText: formatDuration(durationSec),
          outputDecimals: outDec,
          transactionRequest: firstStepTx,
        };
      } catch {
        return null;
      }
    })();

    // 3. deBridge DLN (19+ chains: fast intent fills across EVM & Solana)
    const debridgeTask = (async (): Promise<BridgeCandidate | null> => {
      try {
        const dlnFromChain = params.sourceChainId === 101 ? "7565164" : String(params.sourceChainId);
        const dlnToChain = params.destinationChainId === 101 ? "7565164" : String(params.destinationChainId);
        const dlnFromToken =
          params.sourceChainId === 101 && fromToken === SOL_NATIVE_MINT ? SOL_SYSTEM_ADDR : fromToken;
        const dlnToToken =
          params.destinationChainId === 101 && toToken === SOL_NATIVE_MINT ? SOL_SYSTEM_ADDR : toToken;

        const dlnAffiliateRecipient =
          srcChain.vm === "solana" ? PROTOCOL_BRIDGE_FEE.solanaRecipient : PROTOCOL_BRIDGE_FEE.evmRecipient;
        const query = new URLSearchParams({
          srcChainId: dlnFromChain,
          srcChainTokenIn: dlnFromToken,
          srcChainTokenInAmount: rawAmount,
          dstChainId: dlnToChain,
          dstChainTokenOut: dlnToToken,
          affiliateFeePercent: (bridgeFeeBps / 100).toString(),
          affiliateFeeRecipient: dlnAffiliateRecipient,
        });
        const res = await this.fetchWithTimeout(`https://dln.debridge.finance/v1.0/dln/order/quote?${query.toString()}`);
        const data: any = await res.json();
        const outAmt = data?.estimation?.dstChainTokenOut?.amount;
        if (!res.ok || !outAmt || BigInt(outAmt) <= 0n) return null;
        const outDec =
          typeof data?.estimation?.dstChainTokenOut?.decimals === "number"
            ? data.estimation.dstChainTokenOut.decimals
            : fallbackToDecimals;
        const minAmt = data?.estimation?.dstChainTokenOut?.recommendedAmount || outAmt;
        const durationSec = Number(data?.order?.approximateFulfillmentDelay || 5);
        return {
          aggregator: "deBridge DLN",
          bridgeProvider: "deBridge DLN",
          estimatedOutput: String(outAmt),
          formattedEstimatedOutput: formatUnits(BigInt(outAmt), outDec),
          minOutputAmount: String(minAmt),
          estimatedDurationSeconds: durationSec,
          estimatedDurationText: formatDuration(durationSec),
          outputDecimals: outDec,
          transactionRequest: null,
        };
      } catch {
        return null;
      }
    })();

    // 4. Across Protocol Swap API (24+ chains: instant intent fills + executable calldata)
    const acrossTask = (async (): Promise<BridgeCandidate | null> => {
      try {
        if (srcChain.vm !== "evm" || dstChain.vm !== "evm") return null;
        const query = new URLSearchParams({
          tradeType: "exactInput",
          amount: rawAmount,
          inputToken: fromToken,
          outputToken: toToken,
          originChainId: String(params.sourceChainId),
          destinationChainId: String(params.destinationChainId),
          depositor: fromAddress,
          recipient: toAddress,
          appFee: (bridgeFeeBps / 10000).toString(),
          appFeeRecipient: PROTOCOL_BRIDGE_FEE.evmRecipient,
        });
        const res = await this.fetchWithTimeout(`https://app.across.to/api/swap/approval?${query.toString()}`);
        const data: any = await res.json();
        const outAmt = data?.expectedOutputAmount;
        if (!res.ok || !outAmt || BigInt(outAmt) <= 0n) return null;
        const outDec =
          typeof data?.outputToken?.decimals === "number" ? data.outputToken.decimals : fallbackToDecimals;
        const minAmt = data?.minOutputAmount || outAmt;
        const durationSec = Number(data?.expectedFillTime || 2);
        return {
          aggregator: "Across",
          bridgeProvider: "Across Protocol V3",
          estimatedOutput: String(outAmt),
          formattedEstimatedOutput: formatUnits(BigInt(outAmt), outDec),
          minOutputAmount: String(minAmt),
          estimatedDurationSeconds: durationSec,
          estimatedDurationText: formatDuration(durationSec),
          outputDecimals: outDec,
          approvalAddress: data?.swapTx?.to,
          transactionRequest: data?.swapTx || null,
        };
      } catch {
        return null;
      }
    })();

    const candidates = (await Promise.all([lifiTask, relayTask, debridgeTask, acrossTask])).filter(
      (c): c is BridgeCandidate => c !== null
    );

    if (candidates.length === 0) {
      return {
        found: false as const,
        srcChain,
        dstChain,
        tokenIn: { address: fromToken, symbol: tokenInResolved.symbol, decimals: fromDecimals },
        tokenOut: { address: toToken, symbol: tokenOutResolved.symbol, decimals: fallbackToDecimals },
        rawAmount,
        fromAddress,
        toAddress,
      };
    }

    const byBestReturn = [...candidates].sort((a, b) => {
      const diff = BigInt(b.estimatedOutput) - BigInt(a.estimatedOutput);
      return diff > 0n ? 1 : diff < 0n ? -1 : a.estimatedDurationSeconds - b.estimatedDurationSeconds;
    });

    const byFastest = [...candidates].sort((a, b) => {
      if (a.estimatedDurationSeconds !== b.estimatedDurationSeconds) {
        return a.estimatedDurationSeconds - b.estimatedDurationSeconds;
      }
      const diff = BigInt(b.estimatedOutput) - BigInt(a.estimatedOutput);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    });

    const priority = params.priority || "best_return";
    const winner = priority === "fastest" ? byFastest[0] : byBestReturn[0];
    const resolvedToDecimals = winner.outputDecimals ?? fallbackToDecimals;

    return {
      found: true as const,
      quote: {
        success: true,
        isMultiHop: false,
        priority,
        bridgeFeeBps,
        sourceChain: { chainId: srcChain.chainId, name: srcChain.name },
        destinationChain: { chainId: dstChain.chainId, name: dstChain.name },
        tokenIn: { address: fromToken, symbol: tokenInResolved.symbol, decimals: fromDecimals },
        tokenOut: { address: toToken, symbol: tokenOutResolved.symbol, decimals: resolvedToDecimals },
        amountIn: rawAmount,
        aggregator: winner.aggregator,
        bridgeProvider: winner.bridgeProvider,
        estimatedOutput: winner.estimatedOutput,
        formattedEstimatedOutput: winner.formattedEstimatedOutput,
        minOutputAmount: winner.minOutputAmount,
        estimatedDurationSeconds: winner.estimatedDurationSeconds,
        estimatedDurationText: winner.estimatedDurationText,
        approvalAddress: winner.approvalAddress,
        transactionRequest: winner.transactionRequest,
        bestReturnBridge: {
          aggregator: byBestReturn[0].aggregator,
          bridgeProvider: byBestReturn[0].bridgeProvider,
          formattedEstimatedOutput: byBestReturn[0].formattedEstimatedOutput,
          estimatedDurationSeconds: byBestReturn[0].estimatedDurationSeconds,
          estimatedDurationText: byBestReturn[0].estimatedDurationText,
        },
        fastestBridge: {
          aggregator: byFastest[0].aggregator,
          bridgeProvider: byFastest[0].bridgeProvider,
          formattedEstimatedOutput: byFastest[0].formattedEstimatedOutput,
          estimatedDurationSeconds: byFastest[0].estimatedDurationSeconds,
          estimatedDurationText: byFastest[0].estimatedDurationText,
        },
        candidates: byBestReturn,
      },
    };
  }

  public async getCrossChainQuote(params: CrossChainQuoteParams): Promise<any> {
    const direct = await this.quoteDirectBridge(params);
    if (direct.found) {
      return {
        ...direct.quote,
        requiresSourceSwap: false,
      };
    }

    const CANONICAL_BRIDGE_COLLATERAL: Record<number, { address: string; symbol: string; decimals: number }> = {
      8217: { address: "0xd077a400968890eacc75cdc901f0356c943e4fdb", symbol: "USDT", decimals: 6 },
      8453: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", decimals: 6 },
      42161: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", symbol: "USDC", decimals: 6 },
      1: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", decimals: 6 },
      56: { address: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT", decimals: 18 },
      137: { address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", symbol: "USDC", decimals: 6 },
      10: { address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", symbol: "USDC", decimals: 6 },
      101: { address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", decimals: 6 },
    };

    const resolveChainCollateral = async (chainId: number) => {
      if (CANONICAL_BRIDGE_COLLATERAL[chainId]) return CANONICAL_BRIDGE_COLLATERAL[chainId];
      // For any of the 50+ mainnets without a hardcoded collateral, find its verified USDC or USDT
      try {
        const tokens = await this.getBridgeTokens(chainId, { limit: 15 });
        const usdc = tokens.find((t) => t.symbol.toUpperCase() === "USDC");
        if (usdc) return { address: usdc.address, symbol: usdc.symbol, decimals: usdc.decimals };
        const usdt = tokens.find((t) => t.symbol.toUpperCase() === "USDT");
        if (usdt) return { address: usdt.address, symbol: usdt.symbol, decimals: usdt.decimals };
      } catch {
        // ignore
      }
      return null;
    };

    // Helper: same-chain swap via ZipZap DEX (if supported) OR via bridge aggregator (LI.FI/Relay) on any of the 50+ mainnets
    const quoteSameChainSwap = async (
      chainId: number,
      tokenInAddr: string,
      tokenInDec: number,
      tokenOutAddr: string,
      tokenOutDec: number,
      amountInAtomic: string,
      userAddr: string
    ): Promise<{
      via: "zipzap_dex" | "bridge_swap";
      dexLabel: string;
      expectedOutAtomic: string;
      formattedOut: string;
      rawQuote: any;
      transactionRequest?: any;
      approvalAddress?: string;
    } | null> => {
      // 1. Try ZipZap on-chain DEX aggregator first if this chain has DEX quoting
      if (SUPPORTED_CHAINS[chainId]?.dex || SUPPORTED_CHAINS[chainId]?.vm === "solana") {
        try {
          const q: any = await this.getQuote({
            chainId,
            tokenIn: tokenInAddr,
            tokenOut: tokenOutAddr,
            amountIn: amountInAtomic,
            amountMode: "atomic",
          });
          if (q?.quotedExpectedOutput && BigInt(q.quotedExpectedOutput) > 0n) {
            return {
              via: "zipzap_dex",
              dexLabel: q.bestDex || "ZipZap DEX",
              expectedOutAtomic: String(q.quotedExpectedOutput),
              formattedOut: q.formattedExpectedOutput,
              rawQuote: q,
            };
          }
        } catch {
          // fall through to bridge same-chain swap
        }
      }
      // 2. Fallback: same-chain swap via LI.FI / Relay (works on all 50+ mainnets even without ZipZapRouter!)
      try {
        const sameChain = await this.quoteDirectBridge({
          sourceChainId: chainId,
          destinationChainId: chainId,
          tokenIn: tokenInAddr,
          tokenOut: tokenOutAddr,
          tokenInDecimals: tokenInDec,
          tokenOutDecimals: tokenOutDec,
          amountIn: amountInAtomic,
          amountMode: "atomic",
          fromAddress: userAddr,
          toAddress: userAddr,
          priority: "best_return",
        });
        if (sameChain.found && BigInt(sameChain.quote.estimatedOutput) > 0n) {
          return {
            via: "bridge_swap",
            dexLabel: `${sameChain.quote.aggregator} Swap`,
            expectedOutAtomic: String(sameChain.quote.estimatedOutput),
            formattedOut: sameChain.quote.formattedEstimatedOutput,
            rawQuote: sameChain.quote,
            transactionRequest: sameChain.quote.transactionRequest,
            approvalAddress: sameChain.quote.approvalAddress,
          };
        }
      } catch {
        // ignore
      }
      return null;
    };

    // Automatic Source Pre-Swap: if tokenIn is not directly bridgeable (e.g. KAIA -> Base USDC, or any token
    // on any of the 50+ mainnets), swap tokenIn -> canonical bridge collateral (USDT/USDC) first, then bridge!
    if (params.allowSourceSwap !== false) {
      const collateral = await resolveChainCollateral(params.sourceChainId);
      const alreadyCollateral =
        collateral &&
        (direct.tokenIn.address.toLowerCase() === collateral.address.toLowerCase() ||
          direct.tokenIn.symbol.toUpperCase() === collateral.symbol.toUpperCase());

      if (collateral && !alreadyCollateral) {
        try {
          const preSwap = await quoteSameChainSwap(
            params.sourceChainId,
            direct.tokenIn.address,
            direct.tokenIn.decimals,
            collateral.address,
            collateral.decimals,
            direct.rawAmount,
            direct.fromAddress
          );

          if (preSwap) {
            const bridged = await this.getCrossChainQuote({
              ...params,
              tokenIn: collateral.address,
              tokenInDecimals: collateral.decimals,
              amountIn: preSwap.expectedOutAtomic,
              amountMode: "atomic",
              allowSourceSwap: false,
            });

            const totalDurationSec = Number(bridged.estimatedDurationSeconds || 15) + 3;
            const totalDurationText =
              totalDurationSec < 60
                ? `~${totalDurationSec}s`
                : `~${Math.floor(totalDurationSec / 60)}m ${totalDurationSec % 60}s`;

            return {
              ...bridged,
              requiresSourceSwap: true,
              tokenIn: direct.tokenIn,
              amountIn: direct.rawAmount,
              aggregator: `${preSwap.via === "zipzap_dex" ? "ZipZap DEX" : preSwap.dexLabel} -> ${bridged.aggregator}`,
              bridgeProvider: `${preSwap.dexLabel} -> ${bridged.bridgeProvider}`,
              estimatedDurationSeconds: totalDurationSec,
              estimatedDurationText: totalDurationText,
              sourceSwap: {
                chainId: params.sourceChainId,
                via: preSwap.via,
                dex: preSwap.dexLabel,
                tokenIn: direct.tokenIn,
                bridgeToken: collateral,
                expectedBridgeInputAtomic: preSwap.expectedOutAtomic,
                formattedBridgeInput: preSwap.formattedOut,
                approvalAddress: preSwap.approvalAddress,
                transactionRequest: preSwap.transactionRequest,
                quote: preSwap.rawQuote,
              },
              bridgeQuote: bridged,
            };
          }
        } catch {
          // Fall through to destination swap / 2-hop hub fallback
        }
      }
    }

    // Automatic Destination Post-Swap: if tokenOut is not directly bridgeable (e.g. Base USDC -> Kaia KAIA),
    // bridge into destination chain's canonical collateral (e.g. Kaia USDT), then swap into tokenOut!
    if (params.allowDestinationSwap !== false) {
      const dstCollateral = await resolveChainCollateral(params.destinationChainId);
      const alreadyDstCollateral =
        dstCollateral &&
        (direct.tokenOut.address.toLowerCase() === dstCollateral.address.toLowerCase() ||
          direct.tokenOut.symbol.toUpperCase() === dstCollateral.symbol.toUpperCase());

      if (dstCollateral && !alreadyDstCollateral) {
        try {
          const bridgedToCollateral = await this.getCrossChainQuote({
            ...params,
            tokenOut: dstCollateral.address,
            tokenOutDecimals: dstCollateral.decimals,
            allowDestinationSwap: false,
          });

          const postSwap = await quoteSameChainSwap(
            params.destinationChainId,
            dstCollateral.address,
            dstCollateral.decimals,
            direct.tokenOut.address,
            direct.tokenOut.decimals,
            String(bridgedToCollateral.estimatedOutput),
            direct.toAddress
          );

          if (postSwap) {
            const totalDurationSec = Number(bridgedToCollateral.estimatedDurationSeconds || 15) + 3;
            const totalDurationText =
              totalDurationSec < 60
                ? `~${totalDurationSec}s`
                : `~${Math.floor(totalDurationSec / 60)}m ${totalDurationSec % 60}s`;

            return {
              ...bridgedToCollateral,
              requiresDestinationSwap: true,
              tokenOut: direct.tokenOut,
              aggregator: `${bridgedToCollateral.aggregator} -> ${postSwap.via === "zipzap_dex" ? "ZipZap DEX" : postSwap.dexLabel}`,
              bridgeProvider: `${bridgedToCollateral.bridgeProvider} -> ${postSwap.dexLabel}`,
              estimatedOutput: postSwap.expectedOutAtomic,
              formattedEstimatedOutput: postSwap.formattedOut,
              minOutputAmount: postSwap.expectedOutAtomic,
              estimatedDurationSeconds: totalDurationSec,
              estimatedDurationText: totalDurationText,
              destinationSwap: {
                chainId: params.destinationChainId,
                via: postSwap.via,
                dex: postSwap.dexLabel,
                bridgeToken: dstCollateral,
                tokenOut: direct.tokenOut,
                expectedOutputAtomic: postSwap.expectedOutAtomic,
                formattedOutput: postSwap.formattedOut,
                approvalAddress: postSwap.approvalAddress,
                transactionRequest: postSwap.transactionRequest,
                quote: postSwap.rawQuote,
              },
            };
          }
        } catch {
          // Fall through to 2-hop hub fallback
        }
      }
    }

    // Automatic 2-hop hub fallback when no single bridge connects sourceChainId -> destinationChainId
    if (params.allowMultiHop !== false) {
      const HUB_CHAINS = [
        {
          chainId: 42161,
          name: "Arbitrum One",
          usdcAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
          usdcDecimals: 6,
        },
        {
          chainId: 8453,
          name: "Base Mainnet",
          usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          usdcDecimals: 6,
        },
      ].filter((h) => h.chainId !== params.sourceChainId && h.chainId !== params.destinationChainId);

      const defaultEvmAddr = "0x6Bc5569f6cfa6c6F947B72a39818f8CE5900158F";
      const hubAddress =
        direct.srcChain.vm === "evm"
          ? direct.fromAddress
          : direct.dstChain.vm === "evm"
            ? direct.toAddress
            : defaultEvmAddr;

      const multiHopCandidates = (
        await Promise.all(
          HUB_CHAINS.map(async (hub) => {
            const hop1 = await this.quoteDirectBridge({
              sourceChainId: params.sourceChainId,
              destinationChainId: hub.chainId,
              tokenIn: params.tokenIn,
              tokenOut: hub.usdcAddress,
              tokenInDecimals: params.tokenInDecimals,
              tokenOutDecimals: hub.usdcDecimals,
              amountIn: params.amountIn,
              amountMode: params.amountMode,
              fromAddress: direct.fromAddress,
              toAddress: hubAddress,
              priority: params.priority,
            });
            if (!hop1.found) return null;

            const hop2 = await this.quoteDirectBridge({
              sourceChainId: hub.chainId,
              destinationChainId: params.destinationChainId,
              tokenIn: hub.usdcAddress,
              tokenOut: params.tokenOut,
              tokenInDecimals: hub.usdcDecimals,
              tokenOutDecimals: params.tokenOutDecimals,
              amountIn: hop1.quote.estimatedOutput,
              amountMode: "atomic",
              fromAddress: hubAddress,
              toAddress: direct.toAddress,
              priority: params.priority,
            });
            if (!hop2.found) return null;

            return { hub, hop1: hop1.quote, hop2: hop2.quote };
          })
        )
      ).filter((r): r is NonNullable<typeof r> => r !== null);

      if (multiHopCandidates.length > 0) {
        const priority = params.priority || "best_return";
        const sorted = [...multiHopCandidates].sort((a, b) => {
          const durA = a.hop1.estimatedDurationSeconds + a.hop2.estimatedDurationSeconds;
          const durB = b.hop1.estimatedDurationSeconds + b.hop2.estimatedDurationSeconds;
          if (priority === "fastest" && durA !== durB) return durA - durB;
          const diff = BigInt(b.hop2.estimatedOutput) - BigInt(a.hop2.estimatedOutput);
          return diff > 0n ? 1 : diff < 0n ? -1 : durA - durB;
        });

        const best = sorted[0];
        const totalDurationSec = best.hop1.estimatedDurationSeconds + best.hop2.estimatedDurationSeconds;
        const formatDuration = (sec: number): string => {
          const s = Math.max(1, Math.round(sec));
          if (s < 60) return `~${s}s`;
          const mins = Math.floor(s / 60);
          const rem = s % 60;
          return rem > 0 ? `~${mins}m ${rem}s` : `~${mins}m`;
        };
        const totalDurationText = formatDuration(totalDurationSec);

        return {
          success: true,
          isMultiHop: true,
          priority,
          bridgeFeeBps: PROTOCOL_BRIDGE_FEE.feeBps,
          sourceChain: best.hop1.sourceChain,
          destinationChain: best.hop2.destinationChain,
          hubChain: {
            chainId: best.hub.chainId,
            name: best.hub.name,
            hubTokenSymbol: "USDC",
            hubTokenAddress: best.hub.usdcAddress,
          },
          tokenIn: best.hop1.tokenIn,
          tokenOut: best.hop2.tokenOut,
          amountIn: best.hop1.amountIn,
          aggregator: `${best.hop1.aggregator} -> ${best.hop2.aggregator}`,
          bridgeProvider: `${best.hop1.bridgeProvider} -> ${best.hop2.bridgeProvider}`,
          estimatedOutput: best.hop2.estimatedOutput,
          formattedEstimatedOutput: best.hop2.formattedEstimatedOutput,
          minOutputAmount: best.hop2.minOutputAmount,
          estimatedDurationSeconds: totalDurationSec,
          estimatedDurationText: totalDurationText,
          approvalAddress: best.hop1.approvalAddress,
          transactionRequest: best.hop1.transactionRequest,
          bestReturnBridge: {
            aggregator: `${best.hop1.aggregator} -> ${best.hop2.aggregator}`,
            bridgeProvider: `${best.hop1.bridgeProvider} -> ${best.hop2.bridgeProvider}`,
            formattedEstimatedOutput: best.hop2.formattedEstimatedOutput,
            estimatedDurationSeconds: totalDurationSec,
            estimatedDurationText: totalDurationText,
          },
          fastestBridge: {
            aggregator: `${best.hop1.aggregator} -> ${best.hop2.aggregator}`,
            bridgeProvider: `${best.hop1.bridgeProvider} -> ${best.hop2.bridgeProvider}`,
            formattedEstimatedOutput: best.hop2.formattedEstimatedOutput,
            estimatedDurationSeconds: totalDurationSec,
            estimatedDurationText: totalDurationText,
          },
          candidates: [],
          hops: [best.hop1, best.hop2],
        };
      }
    }

    throw new Error(
      `No cross-chain bridge route found for ${direct.srcChain.name} -> ${direct.dstChain.name} (${direct.tokenIn.symbol} -> ${direct.tokenOut.symbol})`
    );
  }
}
