const labeledWallets = {
  binance: {
    label: "Binance",
    type: "exchange",
    addresses: [
      "0x3f5ce5fbfe3e9af3971dcd840ada4d8a9e6825a9",
      "0xdccf3b77da55107280bd850ea519df3705d1a75a",
      "0x8894e0a0c962cb723c1976a4421c95949be2d4e3",
      "0x4aefa39caeadd662ae31ab0ce7c8c2c9c0a013e8",
      "0x43684d03d81d3a4c70da68febdd61029d426f042",
      "0x18e226459ccf0eec276514a4fd3b226d8961e4d1",
      "0x9f8c163cba728e99993abe7495f06c0a3c8ac8b9",
      "0x978b21a854dbefcd6d51dfd269875d158046240b",
      "0xaba2d404c5c41da5964453a368aff2604ae80a14",
      "0x6d8be5cdf0d7dee1f04e25fd70b001ae3b907824",
      "0x3bce63c6c9abf7a47f52c9a3a7950867700b0158",
    ],
  },
  coinbase: {
    label: "Coinbase",
    type: "exchange",
    addresses: [
      "0x503828976d22510aad0201ac7ec88293211d23da",
      "0xddfabcdc4d8ffc6d5beaf154f18b778f892a0740",
      "0x4a4e859565d9b563afc8e63641542455cff0dfd2",
      "0xb624219480543c54603fb6b07d5eb347e51bffe0",
      "0x333d17d3b42bf7930dbc6e852ca7bcf560a69003",
      "0x8af8485e1f178be06386cd3877fde20626e0284f",
      "0xe1a0ddeb9b5b55e489977b438764e60e314e917c",
      "0x3dd87411a3754deea8cc52c4cf57e2fc254924cc",
      "0x7ed53f6e3de6b2b4156fa8e618506e60d8e65843",
      "0xe1597df1f0e1920f7a296cef27babb40baeeabfc",
    ],
  },
  okx: {
    label: "OKX",
    type: "exchange",
    addresses: [
      "0x6cc5f688a315f3dc28a7781717a9a798a59fda7b",
      "0x236f9f97e0e62388479bf9e5ba4889e46b0273c3",
    ],
  },
  bybit: {
    label: "Bybit",
    type: "exchange",
    addresses: [
      "0xf89d7b9c864f589bbf53a82105107622b35eaa40",
      "0x0a7e3e04fb45af4233a27bcf23f2c94f5babcf39",
    ],
  },
  bybitSecondary: {
    label: "Bybit",
    type: "exchange",
    addresses: [
      "0xa7a93fd0a276fc1c0197a5b5623ed117786eed06",
    ],
  },
  robinhood: {
    label: "Robinhood",
    type: "exchange",
    addresses: [
      "0x40b38765696e3d5d8d9d834d8aad4bb6e418e489",
      "0x73af3bcf944a6559933396c1577b257e2054d935",
      "0x841ed663f2636863d40be4ee76243377dff13a34",
      "0x841ed66344d2356209f26143c3bd9af7dff13a34",
    ],
  },
  btcturk: {
    label: "BtcTurk",
    type: "exchange",
    addresses: [
      "0x76ec5a0d3632b2133d9f1980903305b62678fbd3",
    ],
  },
  kraken: {
    label: "Kraken",
    type: "exchange",
    addresses: [
      "0xd2dd7b597fd2435b6db61ddf48544fd931e6869f",
      "0xb39999a0f98dd2fc4f000b0920836aadc546d63c",
    ],
  },
  bitget: {
    label: "Bitget",
    type: "exchange",
    addresses: [
      "0x0639556f03714a74a5feeaf5736a4a64ff70d206",
    ],
  },
  bitstamp: {
    label: "Bitstamp",
    type: "exchange",
    addresses: [
      "0xdde80e808d1a6dceab1206566e12d17c0452adeb",
    ],
  },
  bitbank: {
    label: "Bitbank",
    type: "exchange",
    addresses: [
      "0x3727cfcbd85390bb11b3ff421878123adb866be8",
    ],
  },
  bithumb: {
    label: "Bithumb",
    type: "exchange",
    addresses: [
      "0x346ff41c596937d3d196a7521e52930210068f6d",
    ],
  },
  mexc: {
    label: "MEXC",
    type: "exchange",
    addresses: [
      "0xffb3118124cdaebd9095fa9a479895042018cac2",
    ],
  },
  upbit: {
    label: "Upbit",
    type: "exchange",
    addresses: [
      "0xefdc8fc1145ea88e3f5698ee7b7b432f083b4246",
    ],
  },
  ace: {
    label: "Ace",
    type: "exchange",
    addresses: [
      "0xf566fd08fec0a858bcf2b3c42fbaced407619b5f",
    ],
  },
  bingx: {
    label: "BingX",
    type: "exchange",
    addresses: [
      "0x74b0e133bee3384dfcfa60b31d85d8e2062de811",
    ],
  },
  cryptoCom: {
    label: "Crypto.com",
    type: "exchange",
    addresses: [
      "0xa8936fee7c499b6bb71a13266145d582c73213b3",
      "0x7aad7840f119f3876ee3569e488c7c4135f695fa",
    ],
  },
  gateIo: {
    label: "Gate.io",
    type: "exchange",
    addresses: [
      "0x0d0707963952f2fba59dd06f2b425ace40b492fe",
    ],
  },
  wintermuteBinanceDeposit: {
    label: "Wintermute",
    type: "market_maker",
    addresses: [
      "0xeae7380dd4cef6fbd1144f49e4d1e6964258a4f4",
      "0xf8191d98ae98d2f7abdfb63a9b0b812b93c873aa",
    ],
  },
  avalancheFoundation: {
    label: "Avalanche Foundation",
    type: "treasury",
    addresses: [
      "0xe4cba45fa12473fdcefdbd7ada8174d1f4a3ce8f",
    ],
  },
  revolut: {
    label: "Revolut",
    type: "exchange",
    addresses: [
    ],
  },
  verifiedAvaxHolders: {
    label: "Unknown Whale",
    type: "unknown_whale",
    addresses: [
      "0x1d48963dd8fada6ab5c2c7b92eba81ecc5030270",
      "0xe1e6375a4961b0745b3abed63309d775050bfb5a",
      "0xa843e9ff8631b655ce9c02948a0339cf3d852e06",
      "0x3eb93b23a2dd4ced46e964f035ecea9bfb55bc73",
      "0x4b20b1b3561eb2e00b87b13216fac2e4d09f8615",
      "0x8834431cb2b1a1ba216dfc540eb475476d51f4e3",
      "0x64a43ce3e8e93202962d1fc94c0c72189a9176e8",
      "0xff31bdaa267352e0b011d26fbe0be0be23128ca9",
      "0x672cf4ea005b287470cccac45100c691bcbb33c4",
      "0xfd7e9a996eb53f5dcb3b7d147fd7daf2013c2ec3",
      "0x55de7d4a1c334992bd46c31a9b54b768465748a0",
      "0x854f0b0a987cd3bb98c7e2feb135c46d75bcbc13",
      "0x94db98734298937ec23708cf35a69471ef2127be",
      "0x5f7750305a0e0879b02030d80b2770cf3e78fcc4",
      "0x0a7e3e042661b944826f8676ee26e89f5babcf39",
    ],
  },
  smartWallets: {
    label: "Smart Wallet",
    type: "smart_wallet",
    addresses: [],
  },
};

module.exports = { labeledWallets };
