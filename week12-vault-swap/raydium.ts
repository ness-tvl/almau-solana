// Minimal Raydium CLMM toolkit (devnet): PDAs, account parsers, tick/price math, instruction builders.
// Layouts and discriminators come from the Raydium CLMM IDL (github.com/raydium-io/raydium-clmm).
import { PublicKey, TransactionInstruction, SystemProgram, SYSVAR_RENT_PUBKEY, AccountMeta } from "@solana/web3.js";

export const CLMM_PROGRAM_ID = new PublicKey("DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH"); // devnet
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const ATA_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export const TICK_ARRAY_SIZE = 60;
export const MIN_TICK = -443636;
export const MAX_TICK = 443636;

const DISC = {
  createPool: [233, 146, 209, 142, 207, 104, 64, 188],
  openPositionT22: [77, 255, 174, 82, 125, 29, 201, 46],
  decreaseLiquidityV2: [58, 127, 188, 62, 79, 82, 196, 96],
  closePosition: [123, 134, 81, 0, 49, 68, 98, 98],
  swapV2: [43, 4, 237, 11, 26, 201, 30, 98],
  ammConfig: [218, 244, 33, 104, 203, 203, 43, 111],
  poolState: [247, 237, 227, 245, 215, 195, 222, 70],
  personalPosition: [70, 111, 150, 126, 230, 15, 25, 117],
};
export const DISCRIMINATORS = DISC;

// ---------------- PDAs ----------------
const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, CLMM_PROGRAM_ID)[0];
const i32be = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
};
const u16be = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
};

export const ammConfigPda = (index: number) => pda([Buffer.from("amm_config"), u16be(index)]);
export const poolPda = (ammConfig: PublicKey, mint0: PublicKey, mint1: PublicKey) =>
  pda([Buffer.from("pool"), ammConfig.toBuffer(), mint0.toBuffer(), mint1.toBuffer()]);
export const poolVaultPda = (pool: PublicKey, mint: PublicKey) =>
  pda([Buffer.from("pool_vault"), pool.toBuffer(), mint.toBuffer()]);
export const observationPda = (pool: PublicKey) => pda([Buffer.from("observation"), pool.toBuffer()]);
export const bitmapExtensionPda = (pool: PublicKey) =>
  pda([Buffer.from("pool_tick_array_bitmap_extension"), pool.toBuffer()]);
export const tickArrayPda = (pool: PublicKey, startIndex: number) =>
  pda([Buffer.from("tick_array"), pool.toBuffer(), i32be(startIndex)]);
export const personalPositionPda = (nftMint: PublicKey) => pda([Buffer.from("position"), nftMint.toBuffer()]);
export const protocolPositionPda = (pool: PublicKey, tickLower: number, tickUpper: number) =>
  pda([Buffer.from("position"), pool.toBuffer(), i32be(tickLower), i32be(tickUpper)]);

export const ata = (owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ATA_PROGRAM_ID)[0];

// ---------------- parsers ----------------
const pk = (d: Buffer, o: number) => new PublicKey(d.subarray(o, o + 32));
const u128 = (d: Buffer, o: number) => d.readBigUInt64LE(o) + (d.readBigUInt64LE(o + 8) << 64n);
const hasDisc = (d: Buffer, disc: number[]) => disc.every((b, i) => d[i] === b);

export interface AmmConfig {
  address: PublicKey;
  index: number;
  tickSpacing: number;
  tradeFeeRate: number; // in 1e-6 (2500 = 0.25%)
}
export function parseAmmConfig(address: PublicKey, data: Buffer): AmmConfig {
  if (!hasDisc(data, DISC.ammConfig)) throw new Error("not an AmmConfig");
  return { address, index: data.readUInt16LE(9), tradeFeeRate: data.readUInt32LE(47), tickSpacing: data.readUInt16LE(51) };
}

export interface PoolState {
  address: PublicKey;
  ammConfig: PublicKey;
  mint0: PublicKey;
  mint1: PublicKey;
  vault0: PublicKey;
  vault1: PublicKey;
  observation: PublicKey;
  decimals0: number;
  decimals1: number;
  tickSpacing: number;
  liquidity: bigint;
  sqrtPriceX64: bigint;
  tickCurrent: number;
  bitmap: bigint[]; // 16 x u64
}
export function parsePool(address: PublicKey, data: Buffer): PoolState {
  if (!hasDisc(data, DISC.poolState)) throw new Error("not a PoolState");
  const bitmap: bigint[] = [];
  for (let i = 0; i < 16; i++) bitmap.push(data.readBigUInt64LE(904 + i * 8));
  return {
    address,
    ammConfig: pk(data, 9),
    mint0: pk(data, 73),
    mint1: pk(data, 105),
    vault0: pk(data, 137),
    vault1: pk(data, 169),
    observation: pk(data, 201),
    decimals0: data[233],
    decimals1: data[234],
    tickSpacing: data.readUInt16LE(235),
    liquidity: u128(data, 237),
    sqrtPriceX64: u128(data, 253),
    tickCurrent: data.readInt32LE(269),
    bitmap,
  };
}

export interface PersonalPosition {
  nftMint: PublicKey;
  pool: PublicKey;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  feesOwed0: bigint;
  feesOwed1: bigint;
}
export function parsePersonalPosition(data: Buffer): PersonalPosition {
  if (!hasDisc(data, DISC.personalPosition)) throw new Error("not a PersonalPositionState");
  return {
    nftMint: pk(data, 9),
    pool: pk(data, 41),
    tickLower: data.readInt32LE(73),
    tickUpper: data.readInt32LE(77),
    liquidity: u128(data, 81),
    feesOwed0: data.readBigUInt64LE(129),
    feesOwed1: data.readBigUInt64LE(137),
  };
}

// ---------------- math ----------------
const Q64 = 2 ** 64;

/** price = amount of token1 per 1 token0, in UI units */
export function priceToSqrtPriceX64(price: number, decimals0: number, decimals1: number): bigint {
  const raw = price * 10 ** (decimals1 - decimals0);
  const s = Math.sqrt(raw) * Q64;
  return BigInt(Math.floor(s / 2 ** 20)) << 20n; // keep within float precision
}
export function sqrtPriceX64ToPrice(sqrtPriceX64: bigint, decimals0: number, decimals1: number): number {
  const s = Number(sqrtPriceX64) / Q64;
  return s * s * 10 ** (decimals0 - decimals1);
}
export const tickToPrice = (tick: number, decimals0: number, decimals1: number) =>
  Math.pow(1.0001, tick) * 10 ** (decimals0 - decimals1);
export const priceToTick = (price: number, decimals0: number, decimals1: number) =>
  Math.floor(Math.log(price * 10 ** (decimals1 - decimals0)) / Math.log(1.0001));
export const sqrtPriceAtTick = (tick: number) => Math.pow(1.0001, tick / 2);

export function alignTick(tick: number, spacing: number, roundUp = false): number {
  const q = Math.floor(tick / spacing) * spacing;
  return roundUp && q !== tick ? q + spacing : q;
}
export function tickArrayStartIndex(tick: number, spacing: number): number {
  const n = TICK_ARRAY_SIZE * spacing;
  return Math.floor(tick / n) * n;
}

/** Start indices of tick arrays marked as initialized in the pool's default bitmap, ascending. */
export function initializedTickArrays(pool: PoolState): number[] {
  const n = TICK_ARRAY_SIZE * pool.tickSpacing;
  const out: number[] = [];
  for (let bit = 0; bit < 1024; bit++) {
    if ((pool.bitmap[bit >> 6] >> BigInt(bit & 63)) & 1n) out.push((bit - 512) * n);
  }
  return out;
}

/** Tick arrays a swap will walk through, starting at the current price, in swap direction. */
export function swapTickArrays(pool: PoolState, zeroForOne: boolean, max = 4): PublicKey[] {
  const current = tickArrayStartIndex(pool.tickCurrent, pool.tickSpacing);
  const all = initializedTickArrays(pool);
  const picked = zeroForOne
    ? all.filter((s) => s <= current).sort((a, b) => b - a)
    : all.filter((s) => s >= current).sort((a, b) => a - b);
  // when moving up, the current array may be below an initialized one that starts exactly at current
  return picked.slice(0, max).map((s) => tickArrayPda(pool.address, s));
}

/** Rough token amounts held by `liquidity` in [tickLower, tickUpper) at the pool's current price (UI units). */
export function positionAmounts(
  pool: PoolState,
  liquidity: bigint,
  tickLower: number,
  tickUpper: number
): { amount0: number; amount1: number } {
  const L = Number(liquidity);
  const sp = Number(pool.sqrtPriceX64) / Q64;
  const sl = sqrtPriceAtTick(tickLower);
  const su = sqrtPriceAtTick(tickUpper);
  let a0 = 0;
  let a1 = 0;
  if (sp <= sl) a0 = (L * (su - sl)) / (sl * su);
  else if (sp >= su) a1 = L * (su - sl);
  else {
    a0 = (L * (su - sp)) / (sp * su);
    a1 = L * (sp - sl);
  }
  return { amount0: a0 / 10 ** pool.decimals0, amount1: a1 / 10 ** pool.decimals1 };
}

/** For a new range, how much token1 is needed per 1 raw token0 (raw units). Infinity if range is above price. */
export function token1PerToken0(pool: PoolState, tickLower: number, tickUpper: number): number {
  const sp = Number(pool.sqrtPriceX64) / Q64;
  const sl = sqrtPriceAtTick(tickLower);
  const su = sqrtPriceAtTick(tickUpper);
  if (sp <= sl) return 0;
  if (sp >= su) return Infinity;
  const L = (sp * su) / (su - sp); // liquidity per 1 token0
  return L * (sp - sl);
}

// ---------------- instruction data helpers ----------------
const le = {
  u64: (n: bigint) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(n);
    return b;
  },
  u128: (n: bigint) => {
    const b = Buffer.alloc(16);
    b.writeBigUInt64LE(n & ((1n << 64n) - 1n));
    b.writeBigUInt64LE(n >> 64n, 8);
    return b;
  },
  i32: (n: number) => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(n);
    return b;
  },
};
const w = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: false });

// ---------------- instructions (called directly from a wallet) ----------------
export function createPoolIx(p: {
  creator: PublicKey;
  ammConfig: PublicKey;
  mint0: PublicKey;
  mint1: PublicKey;
  tokenProgram0: PublicKey;
  tokenProgram1: PublicKey;
  sqrtPriceX64: bigint;
}): { ix: TransactionInstruction; pool: PublicKey } {
  const pool = poolPda(p.ammConfig, p.mint0, p.mint1);
  const ix = new TransactionInstruction({
    programId: CLMM_PROGRAM_ID,
    keys: [
      w(p.creator, true),
      r(p.ammConfig),
      w(pool),
      r(p.mint0),
      r(p.mint1),
      w(poolVaultPda(pool, p.mint0)),
      w(poolVaultPda(pool, p.mint1)),
      w(observationPda(pool)),
      w(bitmapExtensionPda(pool)),
      r(p.tokenProgram0),
      r(p.tokenProgram1),
      r(SystemProgram.programId),
      r(SYSVAR_RENT_PUBKEY),
    ],
    data: Buffer.concat([Buffer.from(DISC.createPool), le.u128(p.sqrtPriceX64), le.u64(0n)]),
  });
  return { ix, pool };
}

export function openPositionIx(p: {
  payer: PublicKey; // pays rent and owns the token accounts
  owner: PublicKey; // NFT owner
  nftMint: PublicKey;
  pool: PoolState;
  tickLower: number;
  tickUpper: number;
  account0: PublicKey;
  account1: PublicKey;
  amount0Max: bigint;
  amount1Max: bigint;
  base0: boolean;
}): TransactionInstruction {
  const s = p.pool;
  const lowerStart = tickArrayStartIndex(p.tickLower, s.tickSpacing);
  const upperStart = tickArrayStartIndex(p.tickUpper, s.tickSpacing);
  return new TransactionInstruction({
    programId: CLMM_PROGRAM_ID,
    keys: [
      w(p.payer, true),
      r(p.owner),
      w(p.nftMint, true),
      w(ata(p.owner, p.nftMint, TOKEN_2022_PROGRAM_ID)),
      w(s.address),
      r(protocolPositionPda(s.address, p.tickLower, p.tickUpper)),
      w(tickArrayPda(s.address, lowerStart)),
      w(tickArrayPda(s.address, upperStart)),
      w(personalPositionPda(p.nftMint)),
      w(p.account0),
      w(p.account1),
      w(s.vault0),
      w(s.vault1),
      r(SYSVAR_RENT_PUBKEY),
      r(SystemProgram.programId),
      r(TOKEN_PROGRAM_ID),
      r(ATA_PROGRAM_ID),
      r(TOKEN_2022_PROGRAM_ID),
      r(s.mint0),
      r(s.mint1),
      w(bitmapExtensionPda(s.address)),
    ],
    data: Buffer.concat([
      Buffer.from(DISC.openPositionT22),
      le.i32(p.tickLower),
      le.i32(p.tickUpper),
      le.i32(lowerStart),
      le.i32(upperStart),
      le.u128(0n),
      le.u64(p.amount0Max),
      le.u64(p.amount1Max),
      Buffer.from([0, 1, p.base0 ? 1 : 0]), // with_metadata=false, base_flag=Some(base0)
    ]),
  });
}

export function swapIx(p: {
  payer: PublicKey;
  pool: PoolState;
  inputAccount: PublicKey;
  outputAccount: PublicKey;
  zeroForOne: boolean; // input is token0
  amountIn: bigint;
  minAmountOut: bigint;
}): TransactionInstruction {
  const s = p.pool;
  const [inVault, outVault, inMint, outMint] = p.zeroForOne
    ? [s.vault0, s.vault1, s.mint0, s.mint1]
    : [s.vault1, s.vault0, s.mint1, s.mint0];
  return new TransactionInstruction({
    programId: CLMM_PROGRAM_ID,
    keys: [
      r(p.payer, true),
      r(s.ammConfig),
      w(s.address),
      w(p.inputAccount),
      w(p.outputAccount),
      w(inVault),
      w(outVault),
      w(s.observation),
      r(TOKEN_PROGRAM_ID),
      r(TOKEN_2022_PROGRAM_ID),
      r(MEMO_PROGRAM_ID),
      r(inMint),
      r(outMint),
      w(bitmapExtensionPda(s.address)),
      ...swapTickArrays(s, p.zeroForOne).map((k) => w(k)),
    ],
    data: Buffer.concat([
      Buffer.from(DISC.swapV2),
      le.u64(p.amountIn),
      le.u64(p.minAmountOut),
      le.u128(0n),
      Buffer.from([1]),
    ]),
  });
}

/** Expected output of a swap ignoring price impact (spot price minus fee) — for slippage limits. */
export function quoteSpot(pool: PoolState, zeroForOne: boolean, amountIn: bigint, feeRate: number): bigint {
  const p = Number(pool.sqrtPriceX64) / Q64;
  const priceRaw = p * p; // raw token1 per raw token0
  const afterFee = Number(amountIn) * (1 - feeRate / 1e6);
  return BigInt(Math.floor(zeroForOne ? afterFee * priceRaw : afterFee / priceRaw));
}
