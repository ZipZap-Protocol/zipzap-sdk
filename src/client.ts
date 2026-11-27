import {
  createPublicClient,
  decodeEventLog,
  encodeFunctionData,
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
  ChainConfig,
  ERC20_ABI,
  QUOTER_V2_ABI,
  SUPPORTED_CHAINS,
  SWAPROUTER02_ABI,
  V2_ROUTER_ABI,
  V3_ROUTER_V1_ABI,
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
    let viemChain: any = base;
    if (chain.chainId === 8217) {
      viemChain = {
        id: 8217,
        name: "Kaia Mainnet",
        nativeCurrency: { name: "Kaia", symbol: "KAIA", decimals: 18 },
        rpcUrls: { default: { http: [chain.rpcUrl] } },
      };
    } else if (chain.chainId === 42161) {
      viemChain = arbitrum;
    }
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

    if (!chain.dex || !chain.routerAddress) {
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

    const quoteV3Tier = async (fee: number, amt: bigint) => {
      try {
        const res = await client.readContract({
          address: dex.quoterV3,
          abi: QUOTER_V2_ABI,
          functionName: "quoteExactInputSingle",
          args: [{ tokenIn: poolTokenIn, tokenOut: poolTokenOut, amountIn: amt, fee, sqrtPriceLimitX96: 0n }],
        });
        const out = (res as readonly [bigint, bigint, number, bigint])[0];
        if (out <= 0n) return null;
        return { dex: `${dex.v3DexName} (${fee / 10000}%)`, protocol: "v3" as const, feeTier: fee, amountOut: out };
      } catch {
        return null;
      }
    };

    const quoteV2 = async (amt: bigint) => {
      try {
        const amounts = (await client.readContract({
          address: dex.v2Router,
          abi: V2_ROUTER_ABI,
          functionName: "getAmountsOut",
          args: [amt, [poolTokenIn, poolTokenOut]],
        })) as readonly bigint[];
        const out = amounts[amounts.length - 1];
        if (!out || out <= 0n) return null;
        return { dex: dex.v2DexName, protocol: "v2" as const, feeTier: undefined, amountOut: out };
      } catch {
        return null;
      }
    };

    const encodeV3 = (fee: number, amt: bigint, deadline: bigint) =>
      dex.v3Style === "swapRouterV1"
        ? encodeFunctionData({
            abi: V3_ROUTER_V1_ABI,
            functionName: "exactInputSingle",
            args: [
              {
                tokenIn: poolTokenIn,
                tokenOut: poolTokenOut,
                fee,
                recipient: chain.routerAddress!,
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
                recipient: chain.routerAddress!,
                amountIn: amt,
                amountOutMinimum: 0n,
                sqrtPriceLimitX96: 0n,
              },
            ],
          });

    const encodeV2 = (amt: bigint, deadline: bigint) =>
      encodeFunctionData({
        abi: V2_ROUTER_ABI,
        functionName: "swapExactTokensForTokens",
        args: [amt, 0n, [poolTokenIn, poolTokenOut], chain.routerAddress!, deadline],
      });

    const candidates = (
      await Promise.all([...V3_FEE_TIERS.map((f) => quoteV3Tier(f, atomicAmountIn)), quoteV2(atomicAmountIn)])
    )
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => (b.amountOut > a.amountOut ? 1 : b.amountOut < a.amountOut ? -1 : 0));

    if (candidates.length === 0) {
      throw new Error(`No on-chain liquidity found on ${chain.name} for ${poolTokenIn} -> ${poolTokenOut}`);
    }

    const bestSingle = candidates[0];
    const bestV3 = candidates.find((c) => c.protocol === "v3");
    const bestV2 = candidates.find((c) => c.protocol === "v2");
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);

    let estimatedOutput = bestSingle.amountOut;
    let isSplitRoute = false;
    let bestDex = bestSingle.dex;
    let routes = [
      {
        shareBps: 10000,
        label: `100% ${bestSingle.dex}`,
        expectedOutput: bestSingle.amountOut.toString(),
        steps: [
          {
            protocol: 2,
            pool: bestSingle.protocol === "v3" ? dex.v3Router : dex.v2Router,
            tokenIn: poolTokenIn,
            tokenOut: poolTokenOut,
            data:
              bestSingle.protocol === "v3"
                ? encodeV3(bestSingle.feeTier!, atomicAmountIn, deadline)
                : encodeV2(atomicAmountIn, deadline),
          },
        ],
      },
    ];

    if (bestV3 && bestV2 && atomicAmountIn >= 10000n) {
      const amtV3 = (atomicAmountIn * 6000n) / 10000n;
      const amtV2 = atomicAmountIn - amtV3;
      const [sV3, sV2] = await Promise.all([quoteV3Tier(bestV3.feeTier!, amtV3), quoteV2(amtV2)]);
      if (sV3 && sV2 && sV3.amountOut + sV2.amountOut > estimatedOutput) {
        estimatedOutput = sV3.amountOut + sV2.amountOut;
        isSplitRoute = true;
        bestDex = `Split: 60% ${bestV3.dex} + 40% ${bestV2.dex}`;
        routes = [
          {
            shareBps: 6000,
            label: `60% ${bestV3.dex}`,
            expectedOutput: sV3.amountOut.toString(),
            steps: [
              {
                protocol: 2,
                pool: dex.v3Router,
                tokenIn: poolTokenIn,
                tokenOut: poolTokenOut,
                data: encodeV3(bestV3.feeTier!, amtV3, deadline),
              },
            ],
          },
          {
            shareBps: 4000,
            label: `40% ${bestV2.dex}`,
            expectedOutput: sV2.amountOut.toString(),
            steps: [
              {
                protocol: 2,
                pool: dex.v2Router,
                tokenIn: poolTokenIn,
                tokenOut: poolTokenOut,
                data: encodeV2(amtV2, deadline),
              },
            ],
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
      routerAddress: chain.routerAddress,
      bestDex,
      isSplitRoute,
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
      candidates: candidates.map((c) => ({
        dex: c.dex,
        protocol: c.protocol,
        feeTier: c.feeTier,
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
