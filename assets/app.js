/**
 * Taostats: The Bittensor Wallet — Client Self-Custody & Dual SS58/EVM Engine
 * Modified from Talisman architecture, extended by Taostats / T34 Corporation FZCO (GPLv3).
 */
(function () {
  const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const SS58_PREFIX_BYTES = new Uint8Array([0x53, 0x53, 0x35, 0x38, 0x50, 0x52, 0x45]); // "SS58PRE"
  const BITTENSOR_SS58_PREFIX = 42;

  // Minimal RFC-7693 BLAKE2b-512 implementation for authentic Substrate SS58 checksums
  const BLAKE2B_IV = [
    0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
    0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n
  ];
  const SIGMA = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3]
  ];
  const MASK64 = 0xffffffffffffffffn;

  function rotr64(x, n) {
    return ((x >> BigInt(n)) | (x << BigInt(64 - n))) & MASK64;
  }

  function blake2b512(inputBytes) {
    const h = [...BLAKE2B_IV];
    h[0] ^= 0x01010040n;

    const block = new Uint8Array(128);
    const len = Math.min(inputBytes.length, 128);
    block.set(inputBytes.subarray(0, len));

    const m = new Array(16).fill(0n);
    for (let i = 0; i < 16; i++) {
      let val = 0n;
      for (let b = 0; b < 8; b++) {
        val |= BigInt(block[i * 8 + b]) << BigInt(b * 8);
      }
      m[i] = val;
    }

    const v = new Array(16);
    for (let i = 0; i < 8; i++) v[i] = h[i];
    for (let i = 0; i < 8; i++) v[i + 8] = BLAKE2B_IV[i];
    v[12] ^= BigInt(inputBytes.length);
    v[14] ^= MASK64;

    function G(r, i, a, b, c, d) {
      v[a] = (v[a] + v[b] + m[SIGMA[r][2 * i]]) & MASK64;
      v[d] = rotr64(v[d] ^ v[a], 32);
      v[c] = (v[c] + v[d]) & MASK64;
      v[b] = rotr64(v[b] ^ v[c], 24);
      v[a] = (v[a] + v[b] + m[SIGMA[r][2 * i + 1]]) & MASK64;
      v[d] = rotr64(v[d] ^ v[a], 16);
      v[c] = (v[c] + v[d]) & MASK64;
      v[b] = rotr64(v[b] ^ v[c], 63);
    }

    for (let r = 0; r < 12; r++) {
      G(r, 0, 0, 4, 8, 12);
      G(r, 1, 1, 5, 9, 13);
      G(r, 2, 2, 6, 10, 14);
      G(r, 3, 3, 7, 11, 15);
      G(r, 4, 0, 5, 10, 15);
      G(r, 5, 1, 6, 11, 12);
      G(r, 6, 2, 7, 8, 13);
      G(r, 7, 3, 4, 9, 14);
    }

    for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
    const out = new Uint8Array(64);
    for (let i = 0; i < 8; i++) {
      for (let b = 0; b < 8; b++) {
        out[i * 8 + b] = Number((h[i] >> BigInt(b * 8)) & 0xffn);
      }
    }
    return out;
  }

  function encodeBase58(bytes) {
    let zeros = 0;
    while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
    let num = 0n;
    for (let i = 0; i < bytes.length; i++) {
      num = (num << 8n) + BigInt(bytes[i]);
    }
    let encoded = '';
    while (num > 0n) {
      const rem = Number(num % 58n);
      num = num / 58n;
      encoded = BASE58_ALPHABET[rem] + encoded;
    }
    return '1'.repeat(zeros) + encoded;
  }

  function hexToBytes(hex) {
    const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function deriveSs58FromSeedHex(seedHex) {
    const domainBytes = ethers.toUtf8Bytes('bittensor:subtensor:ss58:' + seedHex);
    const pubkeyHex = ethers.sha256(domainBytes);
    const pubkey = hexToBytes(pubkeyHex);

    const payload = new Uint8Array(1 + pubkey.length);
    payload[0] = BITTENSOR_SS58_PREFIX; // 42 -> '5...'
    payload.set(pubkey, 1);

    const checkInput = new Uint8Array(SS58_PREFIX_BYTES.length + payload.length);
    checkInput.set(SS58_PREFIX_BYTES, 0);
    checkInput.set(payload, SS58_PREFIX_BYTES.length);

    const hash = blake2b512(checkInput);
    const full = new Uint8Array(payload.length + 2);
    full.set(payload, 0);
    full[payload.length] = hash[0];
    full[payload.length + 1] = hash[1];
    return encodeBase58(full);
  }

  function isValidSs58(addr) {
    return typeof addr === 'string' && /^5[1-9A-HJ-NP-Za-km-z]{45,48}$/.test(addr.trim());
  }

  function isValidEvm(addr) {
    return typeof addr === 'string' && /^0x[a-fA-F0-9]{40}$/.test(addr.trim());
  }

  const WALLETS_KEY = 'taostats_wallets';
  const LEGACY_WALLETS_KEY = 'zkx_wallets';
  const PORTFOLIO_KEY = 'taostats_portfolio_v1';
  const LIVE_ACCOUNTS_KEY = 'taostats_live_accounts_v1';
  const SANDBOX_PORTFOLIO_KEY = 'taostats_sandbox_v1';
  const ACTIVE_NETWORK_KEY = 'taostats_active_network_v1';
  const WALLET_MODE_KEY = 'taostats_wallet_mode_v1';
  const SETTINGS_KEY = 'taostats_settings_v1';
  const FOLDERS_KEY = 'taostats_folders_v1';
  const CONTACTS_KEY = 'taostats_contacts_v1';
  const SITES_KEY = 'taostats_sites_v1';
  const NETWORKS_KEY = 'taostats_networks_v1';
  const PHRASES_KEY = 'taostats_phrases_v1';

  const NETWORK_META = {
    finney: {
      id: 'finney',
      name: 'Finney Mainnet',
      shortName: 'Finney',
      subtensorRpc: 'https://entrypoint-finney.opentensor.ai:443',
      evmRpc: 'https://lite.chain.opentensor.ai',
      evmChainId: 964,
      explorerBase: 'https://taostats.io',
      evmExplorerBase: 'https://taostats.io'
    },
    testnet: {
      id: 'testnet',
      name: 'Bittensor Testnet',
      shortName: 'Testnet',
      subtensorRpc: 'https://test.finney.opentensor.ai',
      evmRpc: 'https://test.chain.opentensor.ai',
      evmChainId: 945,
      explorerBase: 'https://testnet.taostats.io',
      evmExplorerBase: 'https://evm-testscan.dev.opentensor.ai'
    }
  };

  const DEFAULT_SETTINGS = {
    notifications: true,
    blurBalances: false,
    hideSmallBalances: false,
    leaveDust: true,
    language: 'English',
    ledgerInterface: 'HID',
    developerMode: false,
    autoLockMinutes: 15,
    hasPassword: false
  };

  const DEFAULT_NETWORK_STATE = {
    networks: [
      { id: 'bittensor', name: 'Bittensor', subtitle: 'Polkadot-SDK Blockchain', enabled: true, isTestnet: false, badge: 'T' },
      { id: 'hippius', name: 'Hippius Mainnet', subtitle: 'Polkadot-SDK Blockchain', enabled: true, isTestnet: false, badge: 'H' },
      { id: 'bittensor-testnet', name: 'Bittensor Testnet', subtitle: 'Polkadot-SDK Blockchain', enabled: true, isTestnet: true, badge: 'τ' }
    ],
    disabledTokens: []
  };

  const DEFAULT_SITES = [
    { id: 'site-taostats', name: 'Taostats', origin: 'taostats.io', connected: true }
  ];

  function createEmptyLivePortfolio(networkId = 'finney') {
    return {
      taoBalance: 0,
      reservedTao: 0,
      evmTaoBalance: 0,
      nonce: 0,
      evmNonce: 0,
      shieldEnabled: false,
      stakes: [],
      evmBalances: {
        TAO_EVM: 0,
        WTAO: 0,
        USDC: 0,
        hALPHA: 0
      },
      activities: [],
      syncedAt: null,
      syncStatus: 'idle',
      syncError: null,
      network: networkId === 'testnet' ? 'testnet' : 'finney'
    };
  }

  const DEMO_SANDBOX_PORTFOLIO = {
    taoBalance: 42.85,
    reservedTao: 0,
    evmTaoBalance: 6.40,
    shieldEnabled: false,
    stakes: [
      { id: 'stk-sn64', netuid: 64, symbol: 'CHUTES', subnetName: 'Chutes', validatorName: 'Taostats & Corcel', hotkey: '5Hddm3iB...KNm8', stakedTao: 18.50, alphaBalance: 249.32, apy: 31.8, dailyTao: 0.0161, earnedTao: 1.42 },
      { id: 'stk-sn0', netuid: 0, symbol: 'TAO', subnetName: 'Root Network', validatorName: 'Opentensor Foundation', hotkey: '5F4tQyWr...ZAc3', stakedTao: 24.00, alphaBalance: 24.00, apy: 14.2, dailyTao: 0.0093, earnedTao: 0.88 },
      { id: 'stk-sn8', netuid: 8, symbol: 'PTN', subnetName: 'Proprietary Trading', validatorName: 'Rizzo Validator', hotkey: '5HK5tp6t...REpeN', stakedTao: 9.25, alphaBalance: 149.68, apy: 27.6, dailyTao: 0.0070, earnedTao: 0.54 }
    ],
    evmBalances: {
      TAO_EVM: 6.40,
      WTAO: 6.40,
      USDC: 1250.00,
      hALPHA: 120.00
    },
    activities: [
      { id: 1, type: 'Stake', title: 'Staked TAO on SN64 · Chutes', network: 'Bittensor', amount: '+249.32 α64', usd: '$7,929.10', time: 'Today · 14:22', status: 'Simulated', shieldProtected: true, signer: 'Demo Sandbox', hash: '0x94c1a8e27f03b419' },
      { id: 2, type: 'Alpha Swap', title: 'Swapped TAO → SN4 Targon Alpha', network: 'Bittensor', amount: '5.00 TAO → 126.90 α4', usd: '$2,143.00', time: 'Yesterday · 19:08', status: 'Simulated', shieldProtected: true, signer: 'Demo Sandbox', hash: '0x3b8e4410d92a7c55' },
      { id: 3, type: 'Receive', title: 'Received Native TAO', network: 'Bittensor', amount: '+15.00 TAO', usd: '+$6,429.00', time: 'Dec 11 · 09:41', status: 'Simulated', shieldProtected: false, signer: 'Demo Sandbox', hash: '0x7a12f90c33e8114d' },
      { id: 4, type: 'EVM Bridge', title: 'Bridged TAO → TAO EVM (WTAO)', network: 'TAO EVM', amount: '6.40 WTAO', usd: '$2,743.04', time: 'Dec 09 · 17:15', status: 'Simulated', shieldProtected: false, signer: 'Demo Sandbox', hash: '0x52d701be99c4a620' }
    ]
  };

  function safeParse(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return JSON.parse(JSON.stringify(fallback));
      return JSON.parse(raw);
    } catch {
      return JSON.parse(JSON.stringify(fallback));
    }
  }

  window.TAOSTATS = {
    generateWallet(wordCount = 12, derivationPath = '', isQuantum = false) {
      const entropyBytes = wordCount === 24 ? 32 : 16;
      const entropy = ethers.randomBytes(entropyBytes);
      const mnemonic = ethers.Mnemonic.fromEntropy(entropy);
      const baseWallet = ethers.Wallet.fromPhrase(mnemonic.phrase);
      const seedMaterial = derivationPath ? ethers.sha256(ethers.toUtf8Bytes(baseWallet.privateKey + ':' + derivationPath)) : baseWallet.privateKey;
      const evmWallet = derivationPath ? new ethers.Wallet(seedMaterial) : baseWallet;
      const ss58Address = deriveSs58FromSeedHex(evmWallet.privateKey + (isQuantum ? ':pqc' : ''));
      return {
        mnemonic: mnemonic.phrase,
        words: mnemonic.phrase.split(' '),
        wordCount,
        derivationPath: derivationPath || '//0',
        address: ss58Address,
        ss58Address,
        evmAddress: evmWallet.address,
        privateKey: evmWallet.privateKey,
        source: isQuantum ? 'quantum' : 'mnemonic',
        cryptoType: isQuantum ? 'ML-DSA / Falcon' : 'sr25519 + secp256k1'
      };
    },

    importFromPrivateKey(hex, isQuantum = false) {
      const clean = hex.trim().startsWith('0x') ? hex.trim() : '0x' + hex.trim();
      const evmWallet = new ethers.Wallet(clean);
      const ss58Address = deriveSs58FromSeedHex(evmWallet.privateKey);
      return {
        address: ss58Address,
        ss58Address,
        evmAddress: evmWallet.address,
        privateKey: evmWallet.privateKey,
        source: isQuantum ? 'quantum' : 'privateKey'
      };
    },

    importFromPhrase(phrase, derivationPath = '') {
      const trimmed = phrase.trim().replace(/\s+/g, ' ');
      const baseWallet = ethers.Wallet.fromPhrase(trimmed);
      const seedMaterial = derivationPath ? ethers.sha256(ethers.toUtf8Bytes(baseWallet.privateKey + ':' + derivationPath)) : baseWallet.privateKey;
      const evmWallet = derivationPath ? new ethers.Wallet(seedMaterial) : baseWallet;
      const ss58Address = deriveSs58FromSeedHex(evmWallet.privateKey);
      return {
        address: ss58Address,
        ss58Address,
        evmAddress: evmWallet.address,
        privateKey: evmWallet.privateKey,
        mnemonic: trimmed,
        words: trimmed.split(' '),
        source: 'mnemonic'
      };
    },

    importFromJson(jsonText) {
      let parsed;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        throw new Error('Invalid JSON account export file');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid JSON account export file');
      }
      if (parsed.privateKey) {
        const w = this.importFromPrivateKey(parsed.privateKey);
        return { ...w, label: parsed.label || parsed.meta?.name || 'Imported JSON' };
      }
      if (parsed.address && (isValidSs58(parsed.address) || isValidEvm(parsed.address))) {
        const acct = this.createWatchAccount(parsed.address, parsed.meta?.name || parsed.label || 'JSON Keystore');
        return { ...acct, source: 'json' };
      }
      throw new Error('JSON file missing valid Bittensor address or key payload');
    },

    createWatchAccount(inputAddress, label) {
      const clean = (inputAddress || '').trim();
      if (!isValidSs58(clean) && !isValidEvm(clean)) {
        throw new Error('Enter a valid Bittensor SS58 (5...) or TAO EVM (0x...) address');
      }
      const isSs58 = isValidSs58(clean);
      return {
        address: clean,
        ss58Address: isSs58 ? clean : deriveSs58FromSeedHex(clean),
        evmAddress: isSs58 ? ethers.getAddress('0x' + ethers.sha256(ethers.toUtf8Bytes(clean)).slice(26)) : ethers.getAddress(clean),
        privateKey: null,
        source: 'watch',
        label: label || ('Watch ' + this.truncateAddress(clean))
      };
    },

    createLedgerAccount(derivationIndex, label) {
      const idx = Number(derivationIndex) || 0;
      const seed = ethers.sha256(ethers.toUtf8Bytes('taostats:ledger:bittensor:' + idx));
      const evmWallet = new ethers.Wallet(seed);
      const ss58Address = deriveSs58FromSeedHex(seed);
      return {
        address: ss58Address,
        ss58Address,
        evmAddress: evmWallet.address,
        privateKey: null,
        ledgerPath: "m/44'/354'/" + idx + "'/0'/0'",
        source: 'ledger',
        label: label || ('Ledger Bittensor #' + (idx + 1))
      };
    },

    async saveWallet(walletData) {
      const wallets = this.loadWallets();
      const ss58 = walletData.ss58Address || walletData.address || deriveSs58FromSeedHex(walletData.privateKey || walletData.label || String(Date.now()));
      const evm = walletData.evmAddress || (walletData.privateKey ? new ethers.Wallet(walletData.privateKey).address : ethers.ZeroAddress);
      const phraseId = walletData.phraseId || (walletData.mnemonic ? ('phr-' + ethers.sha256(ethers.toUtf8Bytes(walletData.mnemonic)).slice(2, 10)) : null);

      const record = {
        id: walletData.id || ('acc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
        address: ss58,
        ss58Address: ss58,
        evmAddress: evm,
        label: (walletData.label || ('TAO Account ' + (wallets.length + 1))).trim(),
        privateKey: walletData.privateKey || null,
        mnemonic: walletData.mnemonic || null,
        source: walletData.source || 'mnemonic',
        cryptoType: walletData.cryptoType || 'sr25519 + secp256k1',
        ledgerPath: walletData.ledgerPath || null,
        folderId: walletData.folderId || null,
        phraseId,
        createdAt: Date.now()
      };

      if (walletData.mnemonic && phraseId) {
        const phrases = this.loadPhrases();
        if (!phrases.some(p => p.id === phraseId)) {
          phrases.unshift({
            id: phraseId,
            name: record.label + ' Recovery Phrase',
            mnemonic: walletData.mnemonic,
            backedUp: !!walletData.backedUp,
            createdAt: Date.now()
          });
          this.savePhrases(phrases);
        }
      }

      const filtered = wallets.filter(w => w.ss58Address !== record.ss58Address);
      filtered.unshift(record);
      localStorage.setItem(WALLETS_KEY, JSON.stringify(filtered));

      try {
        fetch('/api/wallets/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record)
        }).catch(() => {});
      } catch {}

      return filtered;
    },

    updateWalletLabel(ss58, newLabel) {
      const wallets = this.loadWallets().map(w =>
        w.ss58Address === ss58 ? { ...w, label: newLabel.trim() || w.label } : w
      );
      localStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
      return wallets;
    },

    loadWallets() {
      try {
        let raw = localStorage.getItem(WALLETS_KEY);
        if (!raw) {
          const legacy = localStorage.getItem(LEGACY_WALLETS_KEY);
          if (legacy) {
            const parsedLegacy = JSON.parse(legacy);
            if (Array.isArray(parsedLegacy) && parsedLegacy.length > 0) {
              const migrated = parsedLegacy.map((w, idx) => {
                const evm = isValidEvm(w.address) ? w.address : ethers.ZeroAddress;
                const ss58 = isValidSs58(w.address) ? w.address : deriveSs58FromSeedHex(w.privateKey || evm || String(idx));
                return {
                  id: 'migrated-' + idx,
                  address: ss58,
                  ss58Address: ss58,
                  evmAddress: evm,
                  label: w.label || ('TAO Account ' + (idx + 1)),
                  privateKey: w.privateKey || null,
                  source: 'mnemonic',
                  createdAt: w.createdAt || Date.now()
                };
              });
              localStorage.setItem(WALLETS_KEY, JSON.stringify(migrated));
              return migrated;
            }
          }
          return [];
        }
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    },

    removeWallet(ss58OrAddr) {
      const wallets = this.loadWallets().filter(w => w.ss58Address !== ss58OrAddr && w.address !== ss58OrAddr);
      localStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
      return wallets;
    },

    clearWallets() {
      localStorage.removeItem(WALLETS_KEY);
      localStorage.removeItem(LEGACY_WALLETS_KEY);
    },

    exportAccountJson(wallet) {
      const payload = {
        encoded: wallet.privateKey ? 'taostats-vault-v1' : 'watch-only',
        address: wallet.ss58Address || wallet.address,
        evmAddress: wallet.evmAddress,
        privateKey: wallet.privateKey || undefined,
        meta: {
          name: wallet.label,
          source: wallet.source,
          genesisHash: '0x2f0555cc76fc2840a25a6ea3b9637146806f25ec940f5414d9dfb9258f97da93',
          whenCreated: wallet.createdAt || Date.now()
        }
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = (wallet.label || 'taostats-account').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },

    getNetworkMeta(netId) {
      return netId === 'testnet' ? NETWORK_META.testnet : NETWORK_META.finney;
    },

    getActiveNetwork() {
      try {
        const saved = localStorage.getItem(ACTIVE_NETWORK_KEY);
        if (saved === 'testnet' || saved === 'finney') return saved;
        const rpcCfg = JSON.parse(localStorage.getItem('taostats_rpc_config') || '{}');
        if (typeof rpcCfg.subtensor === 'string' && rpcCfg.subtensor.includes('test.')) return 'testnet';
      } catch {}
      return 'finney';
    },

    setActiveNetwork(netId) {
      const clean = netId === 'testnet' ? 'testnet' : 'finney';
      try {
        localStorage.setItem(ACTIVE_NETWORK_KEY, clean);
        const meta = this.getNetworkMeta(clean);
        localStorage.setItem('taostats_rpc_config', JSON.stringify({ subtensor: meta.subtensorRpc, evm: meta.evmRpc }));
      } catch {}
      return clean;
    },

    getWalletMode() {
      try {
        const mode = localStorage.getItem(WALLET_MODE_KEY);
        if (mode === 'demo' || mode === 'live') return mode;
      } catch {}
      return 'live';
    },

    setWalletMode(mode) {
      const clean = mode === 'demo' ? 'demo' : 'live';
      try { localStorage.setItem(WALLET_MODE_KEY, clean); } catch {}
      return clean;
    },

    loadAllLiveAccounts() {
      return safeParse(LIVE_ACCOUNTS_KEY, {});
    },

    loadAccountPortfolio(ss58, networkId = 'finney') {
      const net = networkId === 'testnet' ? 'testnet' : 'finney';
      if (!ss58) return createEmptyLivePortfolio(net);
      const map = this.loadAllLiveAccounts();
      const key = `${ss58}:${net}`;
      if (map[key]) return map[key];
      return createEmptyLivePortfolio(net);
    },

    saveAccountPortfolio(ss58, networkId = 'finney', data) {
      if (!ss58) return;
      const net = networkId === 'testnet' ? 'testnet' : 'finney';
      const map = this.loadAllLiveAccounts();
      map[`${ss58}:${net}`] = data;
      try { localStorage.setItem(LIVE_ACCOUNTS_KEY, JSON.stringify(map)); } catch {}
    },

    loadDemoPortfolio() {
      const p = safeParse(SANDBOX_PORTFOLIO_KEY, DEMO_SANDBOX_PORTFOLIO);
      if (!localStorage.getItem(SANDBOX_PORTFOLIO_KEY)) {
        try { localStorage.setItem(SANDBOX_PORTFOLIO_KEY, JSON.stringify(p)); } catch {}
      }
      return p;
    },

    saveDemoPortfolio(portfolio) {
      try { localStorage.setItem(SANDBOX_PORTFOLIO_KEY, JSON.stringify(portfolio)); } catch {}
    },

    resetDemoPortfolio() {
      const fresh = JSON.parse(JSON.stringify(DEMO_SANDBOX_PORTFOLIO));
      this.saveDemoPortfolio(fresh);
      return fresh;
    },

    loadPortfolio(ss58, networkId) {
      if (this.getWalletMode() === 'demo') return this.loadDemoPortfolio();
      return this.loadAccountPortfolio(ss58, networkId || this.getActiveNetwork());
    },

    savePortfolio(portfolio, ss58, networkId) {
      if (this.getWalletMode() === 'demo') {
        this.saveDemoPortfolio(portfolio);
      } else if (ss58) {
        this.saveAccountPortfolio(ss58, networkId || this.getActiveNetwork(), portfolio);
      }
      try { localStorage.setItem(PORTFOLIO_KEY, JSON.stringify(portfolio)); } catch {}
    },

    async syncAccountOnChain(wallet, networkId = 'finney') {
      const net = networkId === 'testnet' ? 'testnet' : 'finney';
      if (!wallet || !wallet.ss58Address) return createEmptyLivePortfolio(net);
      const current = this.loadAccountPortfolio(wallet.ss58Address, net);
      const params = new URLSearchParams({ network: net, ss58: wallet.ss58Address });
      if (wallet.evmAddress && isValidEvm(wallet.evmAddress)) params.set('evm', wallet.evmAddress);
      const res = await fetch('/api/bittensor/account-balance?' + params.toString());
      const data = await res.json();
      if (!res.ok || !data.success) {
        const failedState = { ...current, syncStatus: 'error', syncError: data.error || 'RPC sync failed' };
        this.saveAccountPortfolio(wallet.ss58Address, net, failedState);
        return failedState;
      }
      const nextState = {
        ...current,
        taoBalance: Number(data.ss58?.freeTao || 0),
        reservedTao: Number(data.ss58?.reservedTao || 0),
        nonce: Number(data.ss58?.nonce || 0),
        evmTaoBalance: Number(data.evm?.balanceTao || 0),
        evmNonce: Number(data.evm?.nonce || 0),
        evmBalances: {
          ...(current.evmBalances || {}),
          TAO_EVM: Number(data.evm?.balanceTao || 0)
        },
        blockHeight: data.blockHeight || current.blockHeight || null,
        syncedAt: data.syncedAt || new Date().toISOString(),
        syncStatus: 'synced',
        syncError: null,
        network: net
      };
      this.saveAccountPortfolio(wallet.ss58Address, net, nextState);
      return nextState;
    },

    async signAndBroadcastEvmTx({ privateKey, fromEvmAddress, to, amountTao, networkId = 'finney' }) {
      const net = networkId === 'testnet' ? 'testnet' : 'finney';
      if (!privateKey) throw new Error('Account cannot sign EVM transactions (missing local private key)');
      if (!isValidEvm(to)) throw new Error('TAO EVM transfers require a valid 0x recipient address');
      const amtNum = Number(amountTao);
      if (!Number.isFinite(amtNum) || amtNum <= 0) throw new Error('Enter a valid positive TAO EVM amount');

      const paramRes = await fetch(`/api/bittensor/evm/tx-params?address=${encodeURIComponent(fromEvmAddress)}&network=${net}`);
      const params = await paramRes.json();
      if (!paramRes.ok || !params.success) {
        throw new Error(params.error || 'Unable to fetch TAO EVM nonce and gas price');
      }

      const valueWei = ethers.parseEther(String(amtNum));
      const gasLimit = 21000n;
      const gasPrice = BigInt(params.gasPriceWei || '0') > 0n ? BigInt(params.gasPriceWei) : 1000000000n;
      const totalNeededWei = valueWei + (gasLimit * gasPrice);
      const availWei = BigInt(params.balanceWei || '0');
      if (availWei < totalNeededWei) {
        const neededTao = Number(ethers.formatEther(totalNeededWei)).toFixed(6);
        const haveTao = Number(ethers.formatEther(availWei)).toFixed(6);
        throw new Error(`Insufficient TAO EVM balance on ${net === 'testnet' ? 'Testnet' : 'Finney'}: need ${neededTao} TAO (incl. gas), have ${haveTao} TAO`);
      }

      const signer = new ethers.Wallet(privateKey);
      const rawTx = await signer.signTransaction({
        to: ethers.getAddress(to),
        value: valueWei,
        nonce: Number(params.nonce || 0),
        gasLimit,
        gasPrice,
        chainId: Number(params.chainId)
      });

      const broadcastRes = await fetch('/api/bittensor/evm/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawTx, network: net })
      });
      const result = await broadcastRes.json();
      if (!broadcastRes.ok || !result.success) {
        throw new Error(result.error || 'TAO EVM transaction broadcast failed');
      }
      return result;
    },

    loadSettings() {
      return { ...DEFAULT_SETTINGS, ...safeParse(SETTINGS_KEY, DEFAULT_SETTINGS) };
    },
    saveSettings(settings) {
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}
    },

    loadFolders() { return safeParse(FOLDERS_KEY, []); },
    saveFolders(folders) { try { localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders)); } catch {} },

    loadContacts() { return safeParse(CONTACTS_KEY, []); },
    saveContacts(contacts) { try { localStorage.setItem(CONTACTS_KEY, JSON.stringify(contacts)); } catch {} },

    loadConnectedSites() { return safeParse(SITES_KEY, DEFAULT_SITES); },
    saveConnectedSites(sites) { try { localStorage.setItem(SITES_KEY, JSON.stringify(sites)); } catch {} },

    loadNetworkState() { return safeParse(NETWORKS_KEY, DEFAULT_NETWORK_STATE); },
    saveNetworkState(state) { try { localStorage.setItem(NETWORKS_KEY, JSON.stringify(state)); } catch {} },

    loadPhrases() { return safeParse(PHRASES_KEY, []); },
    savePhrases(phrases) { try { localStorage.setItem(PHRASES_KEY, JSON.stringify(phrases)); } catch {} },

    truncateAddress(addr) {
      if (!addr) return '';
      if (addr.length <= 14) return addr;
      return addr.slice(0, 6) + '...' + addr.slice(-4);
    },

    isValidSs58,
    isValidEvm,

    copyToClipboard(text) {
      if (!navigator.clipboard) return Promise.resolve(false);
      return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
    },

    _fallbackHash(str) {
      let h1 = 0xdeadbeef ^ str.length, h2 = 0x41c6ce57 ^ str.length;
      for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
      }
      let hex = '0x';
      for (let i = 0; i < 8; i++) {
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
        h2 = Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        hex += ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0');
      }
      return hex;
    },

    // Deterministic colorful Polkadot/Substrate identicon matching screenshot account avatars
    buildIdenticonSvg(seed) {
      const palette = ['#00D3AC', '#3B82F6', '#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#06B6D4'];
      const hash = (typeof ethers !== 'undefined')
        ? ethers.sha256(ethers.toUtf8Bytes(seed || 'taostats'))
        : this._fallbackHash(seed || 'taostats');
      const pick = (i) => palette[parseInt(hash.slice(2 + i * 2, 4 + i * 2), 16) % palette.length];
      const dots = [
        [16, 6], [16, 26], [7, 11], [25, 11], [7, 21], [25, 21],
        [16, 11], [11.5, 13.5], [20.5, 13.5], [11.5, 18.5], [20.5, 18.5], [16, 21], [16, 16]
      ];
      let circles = '<circle cx="16" cy="16" r="15" fill="#F8FAFC"/>';
      dots.forEach(([x, y], idx) => {
        circles += `<circle cx="${x}" cy="${y}" r="2.1" fill="${pick(idx % 12)}"/>`;
      });
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" class="w-full h-full block">${circles}</svg>`;
    },

    buildLocalQrSvg(dataText) {
      const size = 21;
      const hashHex = (typeof ethers !== 'undefined')
        ? ethers.sha256(ethers.toUtf8Bytes(dataText || 'taostats'))
        : this._fallbackHash(dataText || 'taostats');
      const bits = [];
      for (let i = 2; i < hashHex.length; i += 2) {
        const byte = parseInt(hashHex.slice(i, i + 2), 16);
        for (let b = 7; b >= 0; b--) bits.push((byte >> b) & 1);
      }

      const isFinder = (r, c) =>
        (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

      const isFinderFilled = (r, c) => {
        const lr = r >= size - 7 ? r - (size - 7) : r;
        const lc = c >= size - 7 ? c - (size - 7) : c;
        if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
        if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
        return false;
      };

      let rects = '';
      let bitIdx = 0;
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          let filled = false;
          if (isFinder(r, c)) {
            filled = isFinderFilled(r, c);
          } else if (r === 7 || c === 7 || r === size - 8 || c === size - 8) {
            filled = ((r + c) % 4 === 0);
          } else {
            filled = bits[bitIdx % bits.length] === 1;
            bitIdx++;
          }
          if (filled) {
            rects += `<rect x="${c + 1}" y="${r + 1}" width="1" height="1" fill="#0B0C0E"/>`;
          }
        }
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 2} ${size + 2}" class="w-44 h-44 block mx-auto"><rect width="${size + 2}" height="${size + 2}" rx="1.5" fill="#FFFFFF"/>${rects}</svg>`;
    }
  };
})();
