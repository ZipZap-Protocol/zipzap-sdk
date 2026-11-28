import { ZERO_ADDRESS } from "./contracts.js";

export interface TokenInfo {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  isNative?: boolean;
}

export const CHAIN_TOKENS: Record<number, TokenInfo[]> = {
  // Kaia Mainnet (8217)
  8217: [
    { address: ZERO_ADDRESS, symbol: "KAIA", name: "Kaia Native", decimals: 18, isNative: true },
    { address: "0x19Aac5f612f524B754CA7e7c41cbFa2E981A4432", symbol: "WKAIA", name: "Wrapped KAIA", decimals: 18 },
    { address: "0xd077A400968890Eacc75cdc901F0356c943e4fDb", symbol: "USDt", name: "Tether USD (Kaia Native)", decimals: 6 },
    { address: "0x5C13E303a62Fc5DEdf5B52D66873f2E59fEdADC2", symbol: "USDT", name: "Tether USD (Bridged)", decimals: 6 },
    { address: "0xcee8faf64bb97a73bb51e115aa89c17ffa8dd167", symbol: "oUSDT", name: "Orbit Bridge Klaytn USDT", decimals: 6 },
    { address: "0x754288077D0ab68af294d1739504ea46e21b539e", symbol: "USDC", name: "USD Coin", decimals: 6 },
  ],
  // Base Mainnet (8453)
  8453: [
    { address: ZERO_ADDRESS, symbol: "ETH", name: "Ether Native", decimals: 18, isNative: true },
    { address: "0x4200000000000000000000000000000000000006", symbol: "WETH", name: "Wrapped Ether", decimals: 18 },
    { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", name: "USD Coin", decimals: 6 },
    { address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", symbol: "AERO", name: "Aerodrome", decimals: 18 },
    { address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", symbol: "cbBTC", name: "Coinbase Wrapped BTC", decimals: 8 },
  ],
  // Arbitrum One (42161)
  42161: [
    { address: ZERO_ADDRESS, symbol: "ETH", name: "Ether Native", decimals: 18, isNative: true },
    { address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", symbol: "WETH", name: "Wrapped Ether", decimals: 18 },
    { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", symbol: "USDC", name: "USD Coin", decimals: 6 },
    { address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", symbol: "USDT", name: "Tether USD", decimals: 6 },
    { address: "0x912CE59144191C1204E64559FE8253a0e49E6548", symbol: "ARB", name: "Arbitrum", decimals: 18 },
    { address: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", symbol: "WBTC", name: "Wrapped BTC", decimals: 8 },
  ],
  // Ethereum Mainnet (1)
  1: [
    { address: ZERO_ADDRESS, symbol: "ETH", name: "Ether Native", decimals: 18, isNative: true },
    { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", symbol: "WETH", name: "Wrapped Ether", decimals: 18 },
    { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", name: "USD Coin", decimals: 6 },
    { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", symbol: "USDT", name: "Tether USD", decimals: 6 },
    { address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", symbol: "WBTC", name: "Wrapped BTC", decimals: 8 },
  ],
  // BNB Smart Chain (56)
  56: [
    { address: ZERO_ADDRESS, symbol: "BNB", name: "BNB Native", decimals: 18, isNative: true },
    { address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", symbol: "WBNB", name: "Wrapped BNB", decimals: 18 },
    { address: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT", name: "Tether USD", decimals: 18 },
    { address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", symbol: "USDC", name: "USD Coin", decimals: 18 },
    { address: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", symbol: "CAKE", name: "PancakeSwap", decimals: 18 },
  ],
  // Polygon PoS (137)
  137: [
    { address: ZERO_ADDRESS, symbol: "POL", name: "POL Native", decimals: 18, isNative: true },
    { address: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", symbol: "WPOL", name: "Wrapped POL", decimals: 18 },
    { address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", symbol: "USDC", name: "USD Coin", decimals: 6 },
    { address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", symbol: "USDT", name: "Tether USD", decimals: 6 },
    { address: "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", symbol: "WETH", name: "Wrapped Ether", decimals: 18 },
  ],
  // OP Mainnet (10)
  10: [
    { address: ZERO_ADDRESS, symbol: "ETH", name: "Ether Native", decimals: 18, isNative: true },
    { address: "0x4200000000000000000000000000000000000006", symbol: "WETH", name: "Wrapped Ether", decimals: 18 },
    { address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", symbol: "USDC", name: "USD Coin", decimals: 6 },
    { address: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", symbol: "USDT", name: "Tether USD", decimals: 6 },
    { address: "0x4200000000000000000000000000000000000042", symbol: "OP", name: "Optimism", decimals: 18 },
  ],
  // Solana Mainnet (101)
  101: [
    { address: "So11111111111111111111111111111111111111112", symbol: "SOL", name: "Solana", decimals: 9, isNative: true },
    { address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", name: "USD Coin", decimals: 6 },
    { address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", symbol: "USDT", name: "Tether USD", decimals: 6 },
    { address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter", decimals: 6 },
    { address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", name: "Bonk", decimals: 5 },
    { address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF", name: "dogwifhat", decimals: 6 },
    { address: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", symbol: "RAY", name: "Raydium", decimals: 6 },
    { address: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", symbol: "JitoSOL", name: "Jito Staked SOL", decimals: 9 },
  ],
};

export function resolveToken(chainId: number, symbolOrAddress: string): TokenInfo | undefined {
  const tokens = CHAIN_TOKENS[chainId] || [];
  const normalized = symbolOrAddress.trim().toLowerCase();
  if (normalized === "native") {
    return tokens.find((t) => t.isNative);
  }
  return tokens.find(
    (t) => t.symbol.toLowerCase() === normalized || t.address.toLowerCase() === normalized
  );
}
