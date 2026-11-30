// Week 13: the vault's own liquidity position in the Raydium CLMM pool
//
//   npx ts-node position.ts fund [SOL=0.4]       # send SOL to the authority PDA (rent for the position NFT and tick arrays)
//   npx ts-node position.ts open [width%=20]     # open a position in [price −w%, price +w%) from the strategy's tokens
//   npx ts-node position.ts collect              # collect trading fees earned by the position
//   npx ts-node position.ts close                # remove all liquidity (min amounts −3%) and burn the NFT
//   npx ts-node position.ts rebalance [width%] [--force]   # if price left the range: close, swap back to ~50/50, reopen around the new price
//   npx ts-node position.ts show
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import * as R from "./raydium";
import { Chain, DevnetChain, loadWallet, tokenBalance, ui } from "./chain";
import { VaultClient, loadIdl, vaultAddresses, NESS_MINT, SYSTEM, BN } from "./vault";
import { Ctx, devnetCtx, run as strategyRun } from "./strategy";

const log = (...a: unknown[]) => console.log(...a);
const SYSVAR_RENT = new PublicKey("SysvarRent111111111111111111111111111111111");

async function ctxState(ctx: Ctx) {
  const { chain, client } = ctx;
  const a = vaultAddresses(ctx.underlying);
  const poolAcc = await chain.getAccount(ctx.poolAddress);
  const pool = R.parsePool(ctx.poolAddress, poolAcc!.data);
  const sAcc = await chain.getAccount(a.strategy);
  if (!sAcc) throw new Error("Strategy not attached. Run week 12: strategy.ts init");
  const s = client.decode("Strategy", sAcc.data);
  const nessIs0 = pool.mint0.equals(ctx.underlying);
  return { a, pool, s, nessIs0 };
}

function positionAccounts(ctx: Ctx, pool: R.PoolState, nftMint: PublicKey, tickLower: number, tickUpper: number, s: any) {
  const a = vaultAddresses(ctx.underlying);
  return {
    admin: ctx.admin.publicKey,
    vault: a.vault,
    strategy: a.strategy,
    authority: a.authority,
    clmmProgram: R.CLMM_PROGRAM_ID,
    positionNftMint: nftMint,
    positionNftAccount: R.ata(a.authority, nftMint, R.TOKEN_2022_PROGRAM_ID),
    personalPosition: R.personalPositionPda(nftMint),
    poolState: pool.address,
    protocolPosition: R.protocolPositionPda(pool.address, tickLower, tickUpper),
    poolVault0: pool.vault0,
    poolVault1: pool.vault1,
    tickArrayLower: R.tickArrayPda(pool.address, R.tickArrayStartIndex(tickLower, pool.tickSpacing)),
    tickArrayUpper: R.tickArrayPda(pool.address, R.tickArrayStartIndex(tickUpper, pool.tickSpacing)),
    account0: s.account0 as PublicKey,
    account1: s.account1 as PublicKey,
    systemProgram: SYSTEM,
    tokenProgram: R.TOKEN_PROGRAM_ID,
    tokenProgram2022: R.TOKEN_2022_PROGRAM_ID,
    memoProgram: R.MEMO_PROGRAM_ID,
    mint0: pool.mint0,
    mint1: pool.mint1,
  };
}

const bitmapExt = (pool: R.PoolState) => [{ pubkey: R.bitmapExtensionPda(pool.address), isSigner: false, isWritable: true }];

async function openPosition(ctx: Ctx, widthPct: number) {
  const { chain, client } = ctx;
  const { pool, s, nessIs0 } = await ctxState(ctx);
  if (!s.positionNftMint.equals(PublicKey.default)) throw new Error("A position is already open. Use: close or rebalance");
  const price = R.sqrtPriceX64ToPrice(pool.sqrtPriceX64, pool.decimals0, pool.decimals1);
  const tickLower = R.alignTick(R.priceToTick(price * (1 - widthPct / 100), pool.decimals0, pool.decimals1), pool.tickSpacing);
  const tickUpper = R.alignTick(R.priceToTick(price * (1 + widthPct / 100), pool.decimals0, pool.decimals1), pool.tickSpacing, true);
  const bal0 = await tokenBalance(chain, s.account0);
  const bal1 = await tokenBalance(chain, s.account1);
  if (bal0 === 0n || bal1 === 0n) throw new Error("The strategy needs both tokens. Run: strategy.ts swap <amount> NESS");
  // pick the base token so that the other side is enough (2% margin)
  const need1Per0 = R.token1PerToken0(pool, tickLower, tickUpper);
  const base0 = Number(bal0) * need1Per0 * 1.02 <= Number(bal1);
  const amount0Max = base0 ? (bal0 * 98n) / 100n : bal0;
  const amount1Max = base0 ? bal1 : (bal1 * 98n) / 100n;
  const nft = Keypair.generate();
  const accts: Record<string, PublicKey> = positionAccounts(ctx, pool, nft.publicKey, tickLower, tickUpper, s);
  delete accts.memoProgram;
  accts.rent = SYSVAR_RENT;
  accts.associatedTokenProgram = R.ATA_PROGRAM_ID;
  const sig = await chain.send(
    [
      client.ix(
        "clmm_open_position",
        accts,
        {
          tick_lower: tickLower,
          tick_upper: tickUpper,
          tick_array_lower_start: R.tickArrayStartIndex(tickLower, pool.tickSpacing),
          tick_array_upper_start: R.tickArrayStartIndex(tickUpper, pool.tickSpacing),
          amount_0_max: new BN(amount0Max.toString()),
          amount_1_max: new BN(amount1Max.toString()),
          base_0: base0,
        },
        bitmapExt(pool)
      ),
    ],
    [ctx.admin, nft],
    600_000
  );
  const nessPx = (t: number) => {
    const p = R.tickToPrice(t, pool.decimals0, pool.decimals1);
    return nessIs0 ? p : 1 / p;
  };
  const [lo, hi] = [nessPx(tickLower), nessPx(tickUpper)].sort((x, y) => x - y);
  log(`\nVault position opened: ticks [${tickLower}, ${tickUpper}) = 1 NESS between ${lo.toFixed(4)} and ${hi.toFixed(4)} USDN`);
  log("  position NFT (owned by the vault's authority PDA):", nft.publicKey.toBase58());
  log("  tx:", chain.explorerTx(sig));
}

async function closePosition(ctx: Ctx, rebalance: boolean) {
  const { chain, client } = ctx;
  const { pool, s } = await ctxState(ctx);
  if (s.positionNftMint.equals(PublicKey.default)) throw new Error("No open position");
  const pp = R.parsePersonalPosition((await chain.getAccount(R.personalPositionPda(s.positionNftMint)))!.data);
  const amt = R.positionAmounts(pool, pp.liquidity, pp.tickLower, pp.tickUpper);
  const min0 = BigInt(Math.floor(amt.amount0 * 10 ** pool.decimals0 * 0.97));
  const min1 = BigInt(Math.floor(amt.amount1 * 10 ** pool.decimals1 * 0.97));
  const accts = positionAccounts(ctx, pool, s.positionNftMint, s.tickLower, s.tickUpper, s);
  const sig = await chain.send(
    [client.ix("clmm_close_position", accts, { amount_0_min: new BN(min0.toString()), amount_1_min: new BN(min1.toString()), rebalance }, bitmapExt(pool))],
    [ctx.admin],
    600_000
  );
  log(`\nVault position closed${rebalance ? " (rebalance)" : ""}: liquidity ${pp.liquidity} withdrawn, NFT burned`);
  log(`  minimum accepted: token0 ${ui(min0, pool.decimals0)}, token1 ${ui(min1, pool.decimals1)} (−3%)`);
  log("  tx:", chain.explorerTx(sig));
}

/** After a range exit the strategy holds mostly one token: swap part of it so both sides are ~50/50 by value. */
async function balanceTokens(ctx: Ctx) {
  const { chain } = ctx;
  const { pool, s, nessIs0 } = await ctxState(ctx);
  const raw = R.sqrtPriceX64ToPrice(pool.sqrtPriceX64, pool.decimals0, pool.decimals1);
  const nessPrice = nessIs0 ? raw : 1 / raw;
  const [nessDec, usdnDec] = nessIs0 ? [pool.decimals0, pool.decimals1] : [pool.decimals1, pool.decimals0];
  const ness = ui(await tokenBalance(chain, nessIs0 ? s.account0 : s.account1), nessDec);
  const usdn = ui(await tokenBalance(chain, nessIs0 ? s.account1 : s.account0), usdnDec);
  const excessNess = (ness - usdn / nessPrice) / 2; // in NESS
  log(`\nBalancing before reopening: ${ness.toFixed(4)} NESS + ${usdn.toFixed(4)} USDN`);
  if (excessNess * nessPrice > 0.01) {
    await strategyRun("swap", [excessNess.toFixed(nessDec), "NESS", "15"], ctx);
  } else if (-excessNess * nessPrice > 0.01) {
    await strategyRun("swap", [(-excessNess * nessPrice).toFixed(usdnDec), "USDN", "15"], ctx);
  }
}

export async function run(cmd: string, args: string[], ctx: Ctx): Promise<void> {
  const { chain, client } = ctx;
  const flags = args.filter((x) => x.startsWith("--"));
  const pos = args.filter((x) => !x.startsWith("--"));

  switch (cmd) {
    case "fund": {
      const a = vaultAddresses(ctx.underlying);
      const sol = Number(pos[0] ?? "0.4");
      const sig = await chain.send(
        [SystemProgram.transfer({ fromPubkey: ctx.admin.publicKey, toPubkey: a.authority, lamports: Math.round(sol * 1e9) })],
        [ctx.admin]
      );
      log(`\nSent ${sol} SOL to the authority PDA ${a.authority.toBase58()} (pays rent for Raydium accounts)`);
      log("  tx:", chain.explorerTx(sig));
      break;
    }
    case "open":
      await openPosition(ctx, Number(pos[0] ?? "20"));
      break;
    case "collect": {
      const { pool, s } = await ctxState(ctx);
      if (s.positionNftMint.equals(PublicKey.default)) throw new Error("No open position");
      const [b0, b1] = [await tokenBalance(chain, s.account0), await tokenBalance(chain, s.account1)];
      const accts = positionAccounts(ctx, pool, s.positionNftMint, s.tickLower, s.tickUpper, s);
      const sig = await chain.send([client.ix("clmm_collect_fees", accts, {}, bitmapExt(pool))], [ctx.admin], 600_000);
      const [f0, f1] = [(await tokenBalance(chain, s.account0)) - b0, (await tokenBalance(chain, s.account1)) - b1];
      log(`\nFees collected: ${ui(f0, pool.decimals0)} token0 + ${ui(f1, pool.decimals1)} token1`);
      log("  tx:", chain.explorerTx(sig));
      break;
    }
    case "close":
      await closePosition(ctx, false);
      break;
    case "rebalance": {
      const { pool, s } = await ctxState(ctx);
      if (s.positionNftMint.equals(PublicKey.default)) throw new Error("No open position");
      const inRange = pool.tickCurrent >= s.tickLower && pool.tickCurrent < s.tickUpper;
      if (inRange && !flags.includes("--force")) {
        log(`\nPrice is still in range (tick ${pool.tickCurrent} in [${s.tickLower}, ${s.tickUpper})) — no rebalance needed. Use --force to do it anyway.`);
        break;
      }
      log(`\nPrice ${inRange ? "is in range, forced" : "LEFT the range"}: tick ${pool.tickCurrent}, range [${s.tickLower}, ${s.tickUpper})`);
      await closePosition(ctx, true);
      await balanceTokens(ctx);
      await openPosition(ctx, Number(pos[0] ?? "20"));
      break;
    }
    case "show":
      break;
    default:
      throw new Error(`Unknown command '${cmd}'. Use: fund | open | collect | close | rebalance | show`);
  }

  // ---------- state ----------
  const { a, pool, s, nessIs0 } = await ctxState(ctx);
  const raw = R.sqrtPriceX64ToPrice(pool.sqrtPriceX64, pool.decimals0, pool.decimals1);
  const nessPrice = nessIs0 ? raw : 1 / raw;
  const [nessDec, usdnDec] = nessIs0 ? [pool.decimals0, pool.decimals1] : [pool.decimals1, pool.decimals0];
  const [nessAcc, usdnAcc] = nessIs0 ? [s.account0, s.account1] : [s.account1, s.account0];
  log(`\nPool price: 1 NESS = ${nessPrice.toFixed(6)} USDN (tick ${pool.tickCurrent})`);
  log(`Authority PDA ${a.authority.toBase58()}: ${(((await chain.getAccount(a.authority))?.lamports ?? 0) / 1e9).toFixed(4)} SOL`);
  log(`Strategy free tokens: ${ui(await tokenBalance(chain, nessAcc), nessDec)} NESS + ${ui(await tokenBalance(chain, usdnAcc), usdnDec)} USDN`);
  log(`Rebalances so far: ${s.rebalanceCount}`);
  if (s.positionNftMint.equals(PublicKey.default)) {
    log("Vault CLMM position: none");
    return;
  }
  const ppAcc = await chain.getAccount(R.personalPositionPda(s.positionNftMint));
  const pp = R.parsePersonalPosition(ppAcc!.data);
  const amt = R.positionAmounts(pool, pp.liquidity, pp.tickLower, pp.tickUpper);
  const inRange = pool.tickCurrent >= pp.tickLower && pool.tickCurrent < pp.tickUpper;
  const nessPx = (t: number) => {
    const p = R.tickToPrice(t, pool.decimals0, pool.decimals1);
    return nessIs0 ? p : 1 / p;
  };
  const [lo, hi] = [nessPx(pp.tickLower), nessPx(pp.tickUpper)].sort((x, y) => x - y);
  log(`Vault CLMM position (NFT ${s.positionNftMint.toBase58()}):`);
  log(`  range 1 NESS = ${lo.toFixed(4)} … ${hi.toFixed(4)} USDN, ticks [${pp.tickLower}, ${pp.tickUpper}) — ${inRange ? "IN RANGE, earning fees" : "OUT OF RANGE, not earning → rebalance"}`);
  log(`  liquidity ${pp.liquidity}; holds ≈ ${(nessIs0 ? amt.amount0 : amt.amount1).toFixed(4)} NESS + ${(nessIs0 ? amt.amount1 : amt.amount0).toFixed(4)} USDN`);
  log(`  explorer: ${chain.explorerAddress(R.personalPositionPda(s.positionNftMint))}`);
}

if (require.main === module) {
  const [cmd = "show", ...args] = process.argv.slice(2);
  Promise.resolve()
    .then(() => run(cmd, args, devnetCtx()))
    .catch((e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    });
}
