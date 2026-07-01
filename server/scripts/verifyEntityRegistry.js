const assert = require("node:assert/strict");
const {
  normalizeEntityLabel,
  resolveLocalAddressIdentity,
} = require("../services/addressLabelService");

const exchangeFixtures = [
  ["Binance", "0x6D8bE5cdf0d7DEE1f04E25FD70B001AE3B907824"],
  ["Binance", "0x978B21a854dbEFcD6d51DFd269875d158046240b"],
  ["Binance", "0x3BCE63C6C9ABf7A47f52c9A3a7950867700B0158"],
  ["Binance", "0xaba2d404c5c41da5964453a368aff2604ae80a14"],
  ["Coinbase", "0x333d17d3B42bf7930Dbc6e852cA7Bcf560A69003"],
  ["Coinbase", "0x3DD87411a3754deea8cc52C4CF57E2fC254924Cc"],
  ["Coinbase", "0x7eD53F6E3dE6B2b4156FA8E618506E60D8E65843"],
  ["Coinbase", "0x4a4E859565D9B563afC8e63641542455cff0dFD2"],
  ["Coinbase", "0xB624219480543C54603fb6b07d5eb347E51bffe0"],
  ["Coinbase", "0x8af8485e1F178be06386CD3877Fde20626e0284F"],
  ["Coinbase", "0xE1A0DDeb9b5b55E489977b438764e60e314E917c"],
  ["Coinbase", "0xe1597DF1F0E1920F7a296CeF27babB40BaEeabFC"],
  ["Bybit", "0x0A7E3e04fB45af4233a27bcf23F2c94F5BabCF39"],
  ["Bybit", "0xf89d7b9c864f589bbF53a82105107622B35EaA40"],
  ["Gate.io", "0x0D0707963952f2fBA59dD06f2b425ace40b492Fe"],
  ["Kraken", "0xb39999a0f98dD2Fc4f000b0920836aaDC546D63c"],
  ["Bithumb", "0x346ff41c596937d3d196a7521e52930210068f6d"],
  ["BingX", "0x74b0e133Bee3384DFcFA60b31D85d8e2062De811"],
  ["Crypto.com", "0x7Aad7840F119f3876EE3569e488C7C4135f695fa"],
];

const nonExchangeFixtures = [
  ["Wintermute", "market_maker", "0xeae7380dd4cef6fbd1144f49e4d1e6964258a4f4"],
  ["Wintermute", "market_maker", "0xf8191D98ae98d2f7aBDFB63A9b0b812b93C873AA"],
  ["Avalanche Foundation", "treasury", "0xe4CBA45fa12473fDceFdbd7AdA8174d1F4a3cE8f"],
  ["Unknown Whale", "unknown_whale", "0x1d48963dd8fada6ab5c2c7b92eba81ecc5030270"],
];

for (const [label, address] of exchangeFixtures) {
  const identity = resolveLocalAddressIdentity(address);
  assert(identity, `${address} is missing from the local registry`);
  assert.equal(identity.label, label, `${address} label mismatch`);
  assert.equal(identity.entityType, "exchange", `${address} must resolve as exchange`);
  assert.equal(identity.isExchange, true, `${address} must be exchange-linked`);
}

for (const [label, type, address] of nonExchangeFixtures) {
  const identity = resolveLocalAddressIdentity(address);
  assert(identity, `${address} is missing from the local registry`);
  assert.equal(identity.label, label, `${address} label mismatch`);
  assert.equal(identity.entityType, type, `${address} type mismatch`);
  assert.equal(identity.isExchange, false, `${address} must not resolve as exchange`);
}

assert.equal(normalizeEntityLabel("Wintermute: Binance Deposit"), "Wintermute");
assert.equal(normalizeEntityLabel("Bybit: Hot Wallet 7989093"), "Bybit");
assert.equal(normalizeEntityLabel("Binance: Hot Wallet 10"), "Binance");
assert.equal(normalizeEntityLabel("Coinbase: Coinbase 1"), "Coinbase");

console.log(`Verified ${exchangeFixtures.length + nonExchangeFixtures.length} V1 entity fixtures.`);
process.exit(0);
