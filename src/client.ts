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

export interface ZipZapClientOptions {
  /** Optional custom RPC URL overrides keyed by chainId */
  rpcUrls?: Record<number, string>;
  /** Optional Jupiter API key for higher Solana rate limits */
  jupiterApiKey?: string;
}

export interface QuoteParams {
  chainId: number;
  tokenIn: string;
  tokenOut: string;
  /** Human-readable amount (e.g. "0.1", "100") or atomic units (wei / lamports) */
  amountIn: string;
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

export interface CrossChainQuoteParams {
  sourceChainId: number;
  destinationChainId: number;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  fromAddress?: string;
}

const V3_FEE_TIERS = [100, 500, 3000, 10000] as const;

function parseAtomicAmount(amountStr: string, decimals: number): string {
  const trimmed = amountStr.trim();
  if (trimmed.includes(".")) {
    const [whole, dec = ""] = trimmed.split(".");
    const paddedDec = (dec + "0".repeat(decimals)).slice(0, decimals);
    const atomic = BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(paddedDec || "0");
    return atomic.toString();
  }
  if (BigInt(trimmed) <= 100_000n && decimals >= 6) {
    return (BigInt(trimmed) * 10n ** BigInt(decimals)).toString();
  }
  return trimmed;
}

export class ZipZapClient {
  private readonly rpcUrls: Record<number, string>;
  private readonly jupiterApiKey?: string;

  constructor(options: ZipZapClientOptions = {}) {
    this.rpcUrls = options.rpcUrls || {};
    this.jupiterApiKey = options.jupiterApiKey;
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
      const rawAmount = parseAtomicAmount(params.amountIn, inDecimals);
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
    const atomicAmountIn = BigInt(parseAtomicAmount(params.amountIn, inDecimals));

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

  public async getCrossChainQuote(params: CrossChainQuoteParams) {
    const srcChain = this.getChain(params.sourceChainId);
    const dstChain = this.getChain(params.destinationChainId);
    const tokenInInfo = resolveToken(params.sourceChainId, params.tokenIn);
    const tokenOutInfo = resolveToken(params.destinationChainId, params.tokenOut);
    const fromToken = tokenInInfo?.address || params.tokenIn;
    const toToken = tokenOutInfo?.address || params.tokenOut;
    const fromDecimals = tokenInInfo?.decimals ?? (srcChain.vm === "solana" ? 9 : 18);
    const toDecimals = tokenOutInfo?.decimals ?? (dstChain.vm === "solana" ? 9 : 18);
    const rawAmount = parseAtomicAmount(params.amountIn, fromDecimals);

    const query = new URLSearchParams({
      fromChain: String(params.sourceChainId),
      toChain: String(params.destinationChainId),
      fromToken,
      toToken,
      fromAmount: rawAmount,
      fromAddress: params.fromAddress || "0x6Bc5569f6cfa6c6F947B72a39818f8CE5900158F",
    });

    const res = await fetch(`https://li.quest/v1/quote?${query.toString()}`);
    const data: any = await res.json();
    if (!res.ok || !data?.estimate) {
      throw new Error(`No cross-chain route found: ${data?.message || res.statusText}`);
    }

    const toAmount = String(data.estimate.toAmount);
    return {
      success: true,
      sourceChain: { chainId: srcChain.chainId, name: srcChain.name },
      destinationChain: { chainId: dstChain.chainId, name: dstChain.name },
      tokenIn: { address: fromToken, symbol: tokenInInfo?.symbol || params.tokenIn, decimals: fromDecimals },
      tokenOut: { address: toToken, symbol: tokenOutInfo?.symbol || params.tokenOut, decimals: toDecimals },
      amountIn: rawAmount,
      estimatedOutput: toAmount,
      formattedEstimatedOutput: formatUnits(BigInt(toAmount), toDecimals),
      minOutputAmount: String(data.estimate.toAmountMin || toAmount),
      bridgeProvider: data.toolDetails?.name || data.tool || "Across / Stargate",
      estimatedDurationSeconds: data.estimate.executionDuration ?? 30,
      approvalAddress: data.estimate.approvalAddress,
      transactionRequest: data.transactionRequest || null,
    };
  }
}
