export interface V3VenueConfig {
  id: string;
  name: string;
  router: `0x${string}`;
  quoter: `0x${string}`;
  style: "swapRouterV1" | "swapRouter02";
  feeTiers?: readonly number[];
}

export interface V2VenueConfig {
  id: string;
  name: string;
  router: `0x${string}`;
}

export interface SolidlyVenueConfig {
  id: string;
  name: string;
  router: `0x${string}`;
  factory: `0x${string}`;
}

export interface CamelotVenueConfig {
  id: string;
  name: string;
  router: `0x${string}`;
}

export interface V4VenueConfig {
  id: string;
  name: string;
  poolManager: `0x${string}`;
  quoter: `0x${string}`;
  universalRouter: `0x${string}`;
}

export interface V3FactoryVenueConfig {
  id: string;
  name: string;
  factory: `0x${string}`;
  feeTiers?: readonly number[];
}

export interface V2FactoryVenueConfig {
  id: string;
  name: string;
  factory: `0x${string}`;
  feeBps?: number; // default 30 (0.30%)
}

export interface KlayswapV2VenueConfig {
  id: string;
  name: string;
  factory: `0x${string}`;
}

export interface ChainDexConfig {
  v4Venues?: V4VenueConfig[];
  v3Venues: V3VenueConfig[];
  v3FactoryVenues?: V3FactoryVenueConfig[];
  v2Venues: V2VenueConfig[];
  v2FactoryVenues?: V2FactoryVenueConfig[];
  solidlyVenues?: SolidlyVenueConfig[];
  camelotVenues?: CamelotVenueConfig[];
  klayswapV2Venues?: KlayswapV2VenueConfig[];
  /** Intermediate hub tokens for 2-hop multi-hop routing */
  hubTokens: `0x${string}`[];
}

export interface ChainConfig {
  chainId: number;
  name: string;
  vm: "evm" | "solana";
  routerAddress?: `0x${string}`;
  feeManagerAddress?: `0x${string}`;
  wrappedNative: string;
  nativeCurrency: {
    name: string;
    symbol: string;
    decimals: number;
  };
  rpcUrl: string;
  explorerUrl: string;
  dex?: ChainDexConfig;
}

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;

export const SUPPORTED_CHAINS: Record<number, ChainConfig> = {
  // 1. Kaia Mainnet (Deployed)
  8217: {
    chainId: 8217,
    name: "Kaia Mainnet",
    vm: "evm",
    routerAddress: "0x49d20E59Aa31Ba04F1FA6CD9a374A2d01A4228C6",
    feeManagerAddress: "0x18D834334DEd9292d15603d8dbA44c7a89F8eda5",
    wrappedNative: "0x19Aac5f612f524B754CA7e7c41cbFa2E981A4432",
    nativeCurrency: { name: "Kaia", symbol: "KAIA", decimals: 18 },
    rpcUrl: "https://public-en.node.kaia.io",
    explorerUrl: "https://kaiascan.io",
    dex: {
      v3Venues: [
        {
          id: "dragonswap-v3",
          name: "DragonSwap V3",
          router: "0xA324880f884036E3d21a09B90269E1aC57c7EC8a",
          quoter: "0x673d88960D320909af24db6eE7665aF223fec060",
          style: "swapRouterV1",
          feeTiers: [100, 500, 1000, 3000, 10000],
        },
      ],
      v3FactoryVenues: [
        {
          id: "capybaradex-v3",
          name: "CapybaraDEX V3",
          factory: "0xC4C8310080F209629EC4c349cb2A3c6720e1176D",
          feeTiers: [100, 500, 3000, 10000],
        },
        {
          id: "klayswap-v3",
          name: "KLAYswap V3",
          factory: "0x0Af25138860689F967f142F4B06c29AfC84AE910",
          feeTiers: [100, 500, 3000, 10000],
        },
      ],
      v2Venues: [
        {
          id: "dragonswap-v2",
          name: "DragonSwap V2",
          router: "0x8203cBc504CE43c3Cad07Be0e057f25B1d4DB578",
        },
      ],
      v2FactoryVenues: [
        {
          id: "capybaradex-v2",
          name: "CapybaraDEX V2",
          factory: "0xE4296d6161c8a1554a18dba79C0f825cE23bAE42",
          feeBps: 30,
        },
        {
          id: "claimswap-v2",
          name: "ClaimSwap V2",
          factory: "0x3679c3766E70133Ee4A7eb76031E49d3d1f2B50c",
          feeBps: 30,
        },
      ],
      klayswapV2Venues: [
        {
          id: "klayswap-v2",
          name: "KLAYswap V2",
          factory: "0xc6a2ad8cc6e4a7e08fc37cc5954be07d499e7654",
        },
      ],
      hubTokens: [
        "0x19Aac5f612f524B754CA7e7c41cbFa2E981A4432", // WKAIA
        "0xd077A400968890Eacc75cdc901F0356c943e4fDb", // Native USDt (Kaia)
        "0x5C13E303a62Fc5DEdf5B52D66873f2E59fEdADC2", // USDT
      ],
    },
  },

  // 2. Base Mainnet (Deployed)
  8453: {
    chainId: 8453,
    name: "Base Mainnet",
    vm: "evm",
    routerAddress: "0x6A59007DB02466Bb421c5F1C7A9B6bd33ffC1Ad7",
    feeManagerAddress: "0x8D381d45B801A338C4229174ad9B00081b61e9F6",
    wrappedNative: "0x4200000000000000000000000000000000000006",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrl: "https://mainnet.base.org",
    explorerUrl: "https://basescan.org",
    dex: {
      v4Venues: [
        {
          id: "uniswap-v4",
          name: "Uniswap V4 (Base)",
          poolManager: "0x498581fF718922c3f8e6A244956aF099B2652b2b",
          quoter: "0x0d5e0f971ed27fbff6c2837bf31316121532048d",
          universalRouter: "0x6ff5693b99212da76ad316178a184ab56d299b43",
        },
      ],
      v3Venues: [
        {
          id: "uniswap-v3",
          name: "Uniswap V3 (Base)",
          router: "0x2626664c2603336E57B271c5C0b26F421741e481",
          quoter: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
          style: "swapRouter02",
        },
        {
          id: "pancakeswap-v3",
          name: "PancakeSwap V3 (Base)",
          router: "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
          quoter: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
          style: "swapRouterV1",
          feeTiers: [100, 500, 2500, 10000],
        },
      ],
      v2Venues: [
        {
          id: "uniswap-v2",
          name: "Uniswap V2 (Base)",
          router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
        },
        {
          id: "sushiswap-v2",
          name: "SushiSwap V2 (Base)",
          router: "0x6BDED42c6DA8FBf0d2bA55B2fa120C5e0c8D7891",
        },
      ],
      solidlyVenues: [
        {
          id: "aerodrome",
          name: "Aerodrome",
          router: "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43",
          factory: "0x420DD381b31aEf6683db6B902084cB0FFECe40Da",
        },
      ],
      hubTokens: [
        "0x4200000000000000000000000000000000000006", // WETH
        "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", // USDC
      ],
    },
  },

  // 3. Arbitrum One (Deployed)
  42161: {
    chainId: 42161,
    name: "Arbitrum One",
    vm: "evm",
    routerAddress: "0x34608F078dfa55bdc87592a970f6B259C8712aE7",
    feeManagerAddress: "0x5A3222FAFcD4704957Ed33Aa6E5372A205Ae0713",
    wrappedNative: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrl: "https://arb1.arbitrum.io/rpc",
    explorerUrl: "https://arbiscan.io",
    dex: {
      v4Venues: [
        {
          id: "uniswap-v4",
          name: "Uniswap V4 (Arbitrum)",
          poolManager: "0x360e68faccca8ca495c1b759fd9eee466db9fb32",
          quoter: "0x8928074CA1b241D8Ec02815881c1Af11E8bC5219",
          universalRouter: "0xa51afafe0263b40edaef0df8781ea9aa03e381a3",
        },
      ],
      v3Venues: [
        {
          id: "uniswap-v3",
          name: "Uniswap V3 (Arbitrum)",
          router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
          quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
          style: "swapRouter02",
        },
        {
          id: "pancakeswap-v3",
          name: "PancakeSwap V3 (Arbitrum)",
          router: "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
          quoter: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
          style: "swapRouterV1",
          feeTiers: [100, 500, 2500, 10000],
        },
      ],
      v2Venues: [
        {
          id: "sushiswap-v2",
          name: "SushiSwap V2 (Arbitrum)",
          router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
        },
        {
          id: "uniswap-v2",
          name: "Uniswap V2 (Arbitrum)",
          router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
        },
      ],
      camelotVenues: [
        {
          id: "camelot-v2",
          name: "Camelot V2",
          router: "0xc873fEcbd354f5A56E00E710B90EF4201db2448d",
        },
      ],
      hubTokens: [
        "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", // WETH
        "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", // USDC
        "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", // USDT
      ],
    },
  },

  // 4. Ethereum Mainnet (Live Multi-DEX Quoting, Ready for Router Deployment)
  1: {
    chainId: 1,
    name: "Ethereum Mainnet",
    vm: "evm",
    wrappedNative: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrl: "https://ethereum-rpc.publicnode.com",
    explorerUrl: "https://etherscan.io",
    dex: {
      v4Venues: [
        {
          id: "uniswap-v4",
          name: "Uniswap V4",
          poolManager: "0x000000000004444c5dc75cB358380D2e3dE08A90",
          quoter: "0x52f0e24d1c21c8a0cb1e5a5dd6198556bd9e1203",
          universalRouter: "0x66a9893cc07d91d95644aedd05d03f95e1dba8af",
        },
      ],
      v3Venues: [
        {
          id: "uniswap-v3",
          name: "Uniswap V3",
          router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
          quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
          style: "swapRouter02",
        },
        {
          id: "pancakeswap-v3",
          name: "PancakeSwap V3 (Ethereum)",
          router: "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
          quoter: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
          style: "swapRouterV1",
          feeTiers: [100, 500, 2500, 10000],
        },
      ],
      v2Venues: [
        {
          id: "uniswap-v2",
          name: "Uniswap V2",
          router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
        },
        {
          id: "sushiswap-v2",
          name: "SushiSwap V2",
          router: "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F",
        },
      ],
      hubTokens: [
        "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
        "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // USDC
        "0xdAC17F958D2ee523a2206206994597C13D831ec7", // USDT
      ],
    },
  },

  // 5. BNB Smart Chain (Live Multi-DEX Quoting, Ready for Router Deployment)
  56: {
    chainId: 56,
    name: "BNB Smart Chain",
    vm: "evm",
    wrappedNative: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
    rpcUrl: "https://bsc-rpc.publicnode.com",
    explorerUrl: "https://bscscan.com",
    dex: {
      v4Venues: [
        {
          id: "uniswap-v4",
          name: "Uniswap V4 (BSC)",
          poolManager: "0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF",
          quoter: "0x9f75dd27d6664c475b90e105573e550ff69437b0",
          universalRouter: "0x1906c1d672b88cd1b9ac7593301ca990f94eae07",
        },
      ],
      v3Venues: [
        {
          id: "pancakeswap-v3",
          name: "PancakeSwap V3 (BSC)",
          router: "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
          quoter: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
          style: "swapRouterV1",
          feeTiers: [100, 500, 2500, 10000],
        },
        {
          id: "uniswap-v3",
          name: "Uniswap V3 (BSC)",
          router: "0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2",
          quoter: "0x78D78E420Da98ad378D7799bE8f4AF69033EB077",
          style: "swapRouter02",
        },
      ],
      v2Venues: [
        {
          id: "pancakeswap-v2",
          name: "PancakeSwap V2",
          router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
        },
        {
          id: "biswap-v2",
          name: "BiSwap V2",
          router: "0x3a6d8cA21D1CF76F653A67577FA0D27453350dD8",
        },
      ],
      hubTokens: [
        "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", // WBNB
        "0x55d398326f99059fF775485246999027B3197955", // USDT
        "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", // USDC
      ],
    },
  },

  // 6. Polygon PoS (Live Multi-DEX Quoting, Ready for Router Deployment)
  137: {
    chainId: 137,
    name: "Polygon PoS",
    vm: "evm",
    wrappedNative: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
    nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
    rpcUrl: "https://polygon-bor-rpc.publicnode.com",
    explorerUrl: "https://polygonscan.com",
    dex: {
      v4Venues: [
        {
          id: "uniswap-v4",
          name: "Uniswap V4 (Polygon)",
          poolManager: "0x67366782805870060151383F4BbFF9daB53e5cD6",
          quoter: "0xb3d5c3dfc3a7aebff71895a7191796bffc2c81b9",
          universalRouter: "0x1095692a6237d83c6a72f3f5efedb9a670c49223",
        },
      ],
      v3Venues: [
        {
          id: "uniswap-v3",
          name: "Uniswap V3 (Polygon)",
          router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
          quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
          style: "swapRouter02",
        },
      ],
      v2Venues: [
        {
          id: "quickswap-v2",
          name: "QuickSwap V2",
          router: "0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff",
        },
        {
          id: "sushiswap-v2",
          name: "SushiSwap V2 (Polygon)",
          router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
        },
        {
          id: "uniswap-v2",
          name: "Uniswap V2 (Polygon)",
          router: "0xedf6066a2b290C185783862C7F4776A2C8077AD1",
        },
      ],
      hubTokens: [
        "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", // WPOL
        "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", // USDC
        "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", // USDT
      ],
    },
  },

  // 7. Optimism (Live Multi-DEX Quoting, Ready for Router Deployment)
  10: {
    chainId: 10,
    name: "OP Mainnet",
    vm: "evm",
    wrappedNative: "0x4200000000000000000000000000000000000006",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrl: "https://optimism-rpc.publicnode.com",
    explorerUrl: "https://optimistic.etherscan.io",
    dex: {
      v4Venues: [
        {
          id: "uniswap-v4",
          name: "Uniswap V4 (Optimism)",
          poolManager: "0x9a13f98cb987694c9f086b1f5eb990eea8264ec3",
          quoter: "0x1f3131a13296fb91c90870043742c3cdbff1a8d7",
          universalRouter: "0x851116d9223fabed8e56c0e6b8ad0c31d98b3507",
        },
      ],
      v3Venues: [
        {
          id: "uniswap-v3",
          name: "Uniswap V3 (Optimism)",
          router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
          quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
          style: "swapRouter02",
        },
      ],
      v2Venues: [
        {
          id: "uniswap-v2",
          name: "Uniswap V2 (Optimism)",
          router: "0x4A7b5Da61326A6379179b40d00F57E5bbDC962c2",
        },
      ],
      solidlyVenues: [
        {
          id: "velodrome-v2",
          name: "Velodrome V2",
          router: "0xa062aE8A9c5e11aaA026fc2670B0D65cCc8B2858",
          factory: "0xF1046053aa5682b4F9a81b5481394DA16BE5FF5a",
        },
      ],
      hubTokens: [
        "0x4200000000000000000000000000000000000006", // WETH
        "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", // USDC
      ],
    },
  },

  // 8. Solana Mainnet (Live Jupiter Multi-DEX SVM)
  101: {
    chainId: 101,
    name: "Solana Mainnet",
    vm: "solana",
    wrappedNative: "So11111111111111111111111111111111111111112",
    nativeCurrency: { name: "Solana", symbol: "SOL", decimals: 9 },
    rpcUrl: "https://api.mainnet-beta.solana.com",
    explorerUrl: "https://solscan.io",
  },
};

export const ZIPZAP_ROUTER_ABI = [
  {
    type: "function",
    name: "swap",
    stateMutability: "payable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "minOutputAmount", type: "uint256" },
          { name: "quotedExpectedOutput", type: "uint256" },
          { name: "recipient", type: "address" },
          { name: "deadline", type: "uint256" },
          {
            name: "routes",
            type: "tuple[]",
            components: [
              { name: "shareBps", type: "uint256" },
              {
                name: "steps",
                type: "tuple[]",
                components: [
                  { name: "protocol", type: "uint8" },
                  { name: "pool", type: "address" },
                  { name: "tokenIn", type: "address" },
                  { name: "tokenOut", type: "address" },
                  { name: "data", type: "bytes" },
                ],
              },
            ],
          },
        ],
      },
    ],
    outputs: [
      { name: "finalUserOutput", type: "uint256" },
      { name: "feeCharged", type: "uint256" },
    ],
  },
  {
    type: "event",
    name: "SwapExecuted",
    inputs: [
      { indexed: true, name: "sender", type: "address" },
      { indexed: true, name: "recipient", type: "address" },
      { indexed: false, name: "tokenIn", type: "address" },
      { indexed: false, name: "tokenOut", type: "address" },
      { indexed: false, name: "amountIn", type: "uint256" },
      { indexed: false, name: "finalUserOutput", type: "uint256" },
      { indexed: false, name: "feeCharged", type: "uint256" },
      { indexed: false, name: "isSurplus", type: "bool" },
    ],
  },
] as const;

export const QUOTER_V2_ABI = [
  {
    type: "function",
    name: "quoteExactInputSingle",
    stateMutability: "nonpayable",
    inputs: [
      {
        type: "tuple",
        name: "params",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "fee", type: "uint24" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96After", type: "uint160" },
      { name: "initializedTicksCrossed", type: "uint32" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "quoteExactInput",
    stateMutability: "nonpayable",
    inputs: [
      { name: "path", type: "bytes" },
      { name: "amountIn", type: "uint256" },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96AfterList", type: "uint160[]" },
      { name: "initializedTicksCrossedList", type: "uint32[]" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

export const V2_ROUTER_ABI = [
  {
    type: "function",
    name: "getAmountsOut",
    stateMutability: "view",
    inputs: [
      { name: "amountIn", type: "uint256" },
      { name: "path", type: "address[]" },
    ],
    outputs: [{ name: "amounts", type: "uint256[]" }],
  },
  {
    type: "function",
    name: "swapExactTokensForTokens",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amountIn", type: "uint256" },
      { name: "amountOutMin", type: "uint256" },
      { name: "path", type: "address[]" },
      { name: "to", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "amounts", type: "uint256[]" }],
  },
] as const;

export const CAMELOT_V2_ROUTER_ABI = [
  {
    type: "function",
    name: "getAmountsOut",
    stateMutability: "view",
    inputs: [
      { name: "amountIn", type: "uint256" },
      { name: "path", type: "address[]" },
    ],
    outputs: [{ name: "amounts", type: "uint256[]" }],
  },
  {
    type: "function",
    name: "swapExactTokensForTokensSupportingFeeOnTransferTokens",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amountIn", type: "uint256" },
      { name: "amountOutMin", type: "uint256" },
      { name: "path", type: "address[]" },
      { name: "to", type: "address" },
      { name: "referrer", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

export const AERODROME_ROUTER_ABI = [
  {
    type: "function",
    name: "getAmountsOut",
    stateMutability: "view",
    inputs: [
      { name: "amountIn", type: "uint256" },
      {
        name: "routes",
        type: "tuple[]",
        components: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "stable", type: "bool" },
          { name: "factory", type: "address" },
        ],
      },
    ],
    outputs: [{ name: "amounts", type: "uint256[]" }],
  },
  {
    type: "function",
    name: "swapExactTokensForTokens",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amountIn", type: "uint256" },
      { name: "amountOutMin", type: "uint256" },
      {
        name: "routes",
        type: "tuple[]",
        components: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "stable", type: "bool" },
          { name: "factory", type: "address" },
        ],
      },
      { name: "to", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "amounts", type: "uint256[]" }],
  },
] as const;

export const V3_ROUTER_V1_ABI = [
  {
    type: "function",
    name: "exactInputSingle",
    stateMutability: "payable",
    inputs: [
      {
        type: "tuple",
        name: "params",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "recipient", type: "address" },
          { name: "deadline", type: "uint256" },
          { name: "amountIn", type: "uint256" },
          { name: "amountOutMinimum", type: "uint256" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "exactInput",
    stateMutability: "payable",
    inputs: [
      {
        type: "tuple",
        name: "params",
        components: [
          { name: "path", type: "bytes" },
          { name: "recipient", type: "address" },
          { name: "deadline", type: "uint256" },
          { name: "amountIn", type: "uint256" },
          { name: "amountOutMinimum", type: "uint256" },
        ],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
] as const;

export const SWAPROUTER02_ABI = [
  {
    type: "function",
    name: "exactInputSingle",
    stateMutability: "payable",
    inputs: [
      {
        type: "tuple",
        name: "params",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "recipient", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "amountOutMinimum", type: "uint256" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "exactInput",
    stateMutability: "payable",
    inputs: [
      {
        type: "tuple",
        name: "params",
        components: [
          { name: "path", type: "bytes" },
          { name: "recipient", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "amountOutMinimum", type: "uint256" },
        ],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
] as const;

export const ERC20_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }],
  },
  {
    type: "function",
    name: "symbol",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const V4_QUOTER_ABI = [
  {
    type: "function",
    name: "quoteExactInputSingle",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "params",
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
          { name: "exactAmount", type: "uint128" },
          { name: "hookData", type: "bytes" },
        ],
      },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

export const UNIVERSAL_ROUTER_ABI = [
  {
    type: "function",
    name: "execute",
    stateMutability: "payable",
    inputs: [
      { name: "commands", type: "bytes" },
      { name: "inputs", type: "bytes[]" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

export const V3_FACTORY_ABI = [
  {
    type: "function",
    name: "getPool",
    stateMutability: "view",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "tokenB", type: "address" },
      { name: "fee", type: "uint24" },
    ],
    outputs: [{ name: "pool", type: "address" }],
  },
] as const;

export const V3_POOL_STATE_ABI = [
  { type: "function", name: "token0", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "liquidity", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint128" }] },
  {
    type: "function",
    name: "slot0",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "sqrtPriceX96", type: "uint160" },
      { name: "tick", type: "int24" },
      { name: "observationIndex", type: "uint16" },
      { name: "observationCardinality", type: "uint16" },
      { name: "observationCardinalityNext", type: "uint16" },
      { name: "feeProtocol", type: "uint8" },
      { name: "unlocked", type: "bool" },
    ],
  },
] as const;

export const KLAYSWAP_V2_FACTORY_ABI = [
  {
    type: "function",
    name: "tokenToPool",
    stateMutability: "view",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "tokenB", type: "address" },
    ],
    outputs: [{ name: "pool", type: "address" }],
  },
  {
    type: "function",
    name: "exchangeKctPos",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "amountA", type: "uint256" },
      { name: "tokenB", type: "address" },
      { name: "amountB", type: "uint256" },
      { name: "path", type: "address[]" },
    ],
    outputs: [],
  },
] as const;

export const KLAYSWAP_V2_POOL_ABI = [
  {
    type: "function",
    name: "estimatePos",
    stateMutability: "view",
    inputs: [
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
] as const;

export const V2_FACTORY_ABI = [
  {
    type: "function",
    name: "getPair",
    stateMutability: "view",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "tokenB", type: "address" },
    ],
    outputs: [{ name: "pair", type: "address" }],
  },
] as const;

export const V2_PAIR_STATE_ABI = [
  { type: "function", name: "token0", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  {
    type: "function",
    name: "getReserves",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "reserve0", type: "uint112" },
      { name: "reserve1", type: "uint112" },
      { name: "blockTimestampLast", type: "uint32" },
    ],
  },
] as const;
