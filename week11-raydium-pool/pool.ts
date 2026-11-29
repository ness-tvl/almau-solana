// Week 11: own test token + Raydium CLMM pool in devnet
//
//   npx ts-node pool.ts token            # create test token "Ness USD" (USDN, Token-2022 + metadata), mint 1 000 000
//   npx ts-node pool.ts configs          # list Raydium CLMM fee tiers (AmmConfig) available in devnet
//   npx ts-node pool.ts create [price]   # create CLMM pool NESS/USDN, price = USDN per 1 NESS (default 0.5)
//   npx ts-node pool.ts seed <NESS>      # add liquidity from your wallet in a wide range (price ×0.25 … ×4)
//   npx ts-node pool.ts swap <amount> <NESS|USDN> [slippage%=3]   # swap from your wallet with a minimum-output limit
//   npx ts-node pool.ts show             # price, tick, liquidity, pool balances, your position
//
// State is saved to pool.json and reused by weeks 12–14.
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ExtensionType,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMetadataPointerInstruction,
  createInitializeMintInstruction,
  createMintToInstruction,
  getMintLen,
  LENGTH_SIZE,
  TYPE_SIZE,
} from "@solana/spl-token";
import { createInitializeInstruction, createUpdateFieldInstruction, pack } from "@solana/spl-token-metadata";
import * as fs from "fs";
import * as path from "path";
import * as R from "./raydium";
import { Chain, DevnetChain, loadWallet, tokenBalance, toRaw, ui } from "./chain";

export const NESS_MINT = new PublicKey("6YFZpZNubXndLAduv2uiPa3LCE3wdSRigtrcLGwojEyZ");
const NESS_DECIMALS = 9;
const USDN_DECIMALS = 6;

export interface PoolFile {
  usdnMint?: string;
  ammConfig?: string;
  pool?: string;
  seedPositionNft?: string;
}

export class PoolStore {
  constructor(public file: string) {}
  load(): PoolFile {
    return fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, "utf-8")) : {};
  }
  save(p: PoolFile) {
    fs.writeFileSync(this.file, JSON.stringify(p, null, 2) + "\n");
  }
}

const log = (...a: unknown[]) => console.log(...a);

export async function listConfigs(chain: Chain, maxIndex = 40): Promise<R.AmmConfig[]> {
  const out: R.AmmConfig[] = [];
  let misses = 0;
  for (let i = 0; i <= maxIndex && misses < 5; i++) {
    const addr = R.ammConfigPda(i);
    const acc = await chain.getAccount(addr);
    if (acc && acc.owner.equals(R.CLMM_PROGRAM_ID)) {
      out.push(R.parseAmmConfig(addr, acc.data));
      misses = 0;
    } else misses++; // indices are consecutive: stop after a gap
  }
  return out;
}

async function tokenProgramOf(chain: Chain, mint: PublicKey): Promise<PublicKey> {
  const a = await chain.getAccount(mint);
  if (!a) throw new Error(`Mint ${mint.toBase58()} not found`);
  return a.owner;
}

export async function loadPool(chain: Chain, store: PoolStore): Promise<R.PoolState> {
  const s = store.load();
  if (!s.pool) throw new Error("Pool not created yet. Run: create");
  const acc = await chain.getAccount(new PublicKey(s.pool));
  if (!acc) throw new Error("Pool account not found on chain");
  return R.parsePool(new PublicKey(s.pool), acc.data);
}

export async function run(cmd: string, args: string[], chain: Chain, wallet: Keypair, store: PoolStore, nessMint = NESS_MINT) {
  const state = store.load();
  log("Wallet:", wallet.publicKey.toBase58());

  switch (cmd) {
    // ---------------- 1. test token ----------------
    case "token": {
      if (state.usdnMint) {
        log("USDN already created:", state.usdnMint);
        break;
      }
      const mintKp = Keypair.generate();
      const mint = mintKp.publicKey;
      const meta = {
        name: "Ness USD",
        symbol: "USDN",
        uri: "https://raw.githubusercontent.com/solana-developers/opos-asset/main/assets/DeveloperPortal/metadata.json",
      };
      const mintLen = getMintLen([ExtensionType.MetadataPointer]);
      const metaLen =
        TYPE_SIZE +
        LENGTH_SIZE +
        pack({ updateAuthority: wallet.publicKey, mint, ...meta, additionalMetadata: [["course", "AlmaU Solana Week 11"]] }).length;
      const lamports = await chain.rent(mintLen + metaLen);
      const owner = wallet.publicKey;
      const myAta = R.ata(owner, mint, R.TOKEN_2022_PROGRAM_ID);
      const sig = await chain.send(
        [
          SystemProgram.createAccount({ fromPubkey: owner, newAccountPubkey: mint, space: mintLen, lamports, programId: R.TOKEN_2022_PROGRAM_ID }),
          createInitializeMetadataPointerInstruction(mint, owner, mint, R.TOKEN_2022_PROGRAM_ID),
          createInitializeMintInstruction(mint, USDN_DECIMALS, owner, null, R.TOKEN_2022_PROGRAM_ID),
          createInitializeInstruction({
            programId: R.TOKEN_2022_PROGRAM_ID,
            metadata: mint,
            updateAuthority: owner,
            mint,
            mintAuthority: owner,
            ...meta,
          }),
          createUpdateFieldInstruction({
            programId: R.TOKEN_2022_PROGRAM_ID,
            metadata: mint,
            updateAuthority: owner,
            field: "course",
            value: "AlmaU Solana Week 11",
          }),
          createAssociatedTokenAccountIdempotentInstruction(owner, myAta, owner, mint, R.TOKEN_2022_PROGRAM_ID),
          createMintToInstruction(mint, myAta, owner, 1_000_000n * 10n ** BigInt(USDN_DECIMALS), [], R.TOKEN_2022_PROGRAM_ID),
        ],
        [wallet, mintKp]
      );
      store.save({ ...state, usdnMint: mint.toBase58() });
      log("\nTest token created: Ness USD (USDN), 6 decimals");
      log("  mint:", mint.toBase58());
      log("  minted 1 000 000 USDN to", myAta.toBase58());
      log("  tx:", chain.explorerTx(sig));
      log("  explorer:", chain.explorerAddress(mint));
      break;
    }

    // ---------------- 2. fee tiers ----------------
    case "configs": {
      const cfgs = await listConfigs(chain);
      log(`\nRaydium CLMM AmmConfig accounts in this cluster: ${cfgs.length}`);
      for (const c of cfgs)
        log(`  index ${c.index}: fee ${(c.tradeFeeRate / 1e4).toFixed(2)}%  tick spacing ${c.tickSpacing}  ${c.address.toBase58()}`);
      break;
    }

    // ---------------- 3. pool ----------------
    case "create": {
      if (!state.usdnMint) throw new Error("Create the test token first: token");
      if (state.pool) {
        log("Pool already created:", state.pool);
        break;
      }
      const priceNessInUsdn = Number(args[0] ?? "0.5");
      const cfgs = await listConfigs(chain);
      if (!cfgs.length) throw new Error("No AmmConfig found");
      // prefer the 0.25% tier (tick spacing 60) — a typical tier for a volatile pair
      const cfg = cfgs.find((c) => c.tickSpacing === 60) ?? cfgs.find((c) => c.tickSpacing === 10) ?? cfgs[0];
      const usdn = new PublicKey(state.usdnMint);
      const nessIs0 = Buffer.compare(nessMint.toBuffer(), usdn.toBuffer()) < 0;
      const [mint0, mint1] = nessIs0 ? [nessMint, usdn] : [usdn, nessMint];
      const [dec0, dec1] = nessIs0 ? [NESS_DECIMALS, USDN_DECIMALS] : [USDN_DECIMALS, NESS_DECIMALS];
      const price01 = nessIs0 ? priceNessInUsdn : 1 / priceNessInUsdn; // token1 per token0
      const sqrtPriceX64 = R.priceToSqrtPriceX64(price01, dec0, dec1);
      const { ix, pool } = R.createPoolIx({
        creator: wallet.publicKey,
        ammConfig: cfg.address,
        mint0,
        mint1,
        tokenProgram0: await tokenProgramOf(chain, mint0),
        tokenProgram1: await tokenProgramOf(chain, mint1),
        sqrtPriceX64,
      });
      const sig = await chain.send([ix], [wallet]);
      store.save({ ...state, ammConfig: cfg.address.toBase58(), pool: pool.toBase58() });
      log(`\nCLMM pool created: NESS/USDN, fee ${(cfg.tradeFeeRate / 1e4).toFixed(2)}%, tick spacing ${cfg.tickSpacing}`);
      log(`  token0 = ${nessIs0 ? "NESS" : "USDN"}, token1 = ${nessIs0 ? "USDN" : "NESS"} (Raydium sorts mints by address)`);
      log(`  initial price: 1 NESS = ${priceNessInUsdn} USDN`);
      log("  pool:", pool.toBase58());
      log("  tx:", chain.explorerTx(sig));
      break;
    }

    // ---------------- 4. liquidity from the wallet ----------------
    case "seed": {
      const pool = await loadPool(chain, store);
      const nessIs0 = pool.mint0.equals(nessMint);
      const amountNess = toRaw(args[0] ?? "200", NESS_DECIMALS);
      const price = R.sqrtPriceX64ToPrice(pool.sqrtPriceX64, pool.decimals0, pool.decimals1);
      const tickLower = R.alignTick(R.priceToTick(price / 4, pool.decimals0, pool.decimals1), pool.tickSpacing);
      const tickUpper = R.alignTick(R.priceToTick(price * 4, pool.decimals0, pool.decimals1), pool.tickSpacing, true);
      const acc0 = R.ata(wallet.publicKey, pool.mint0, await tokenProgramOf(chain, pool.mint0));
      const acc1 = R.ata(wallet.publicKey, pool.mint1, await tokenProgramOf(chain, pool.mint1));
      const bal0 = await tokenBalance(chain, acc0);
      const bal1 = await tokenBalance(chain, acc1);
      const nft = Keypair.generate();
      const ix = R.openPositionIx({
        payer: wallet.publicKey,
        owner: wallet.publicKey,
        nftMint: nft.publicKey,
        pool,
        tickLower,
        tickUpper,
        account0: acc0,
        account1: acc1,
        amount0Max: nessIs0 ? amountNess : bal0,
        amount1Max: nessIs0 ? bal1 : amountNess,
        base0: nessIs0,
      });
      const sig = await chain.send([ix], [wallet, nft], 600_000);
      store.save({ ...state, seedPositionNft: nft.publicKey.toBase58() });
      const t2p = (t: number) => R.tickToPrice(t, pool.decimals0, pool.decimals1);
      const nessPrice = (t: number) => (nessIs0 ? t2p(t) : 1 / t2p(t));
      const [pLo, pHi] = [nessPrice(tickLower), nessPrice(tickUpper)].sort((a, b) => a - b);
      log(`\nLiquidity added: ${ui(amountNess, NESS_DECIMALS)} NESS + matching USDN`);
      log(`  range: ticks [${tickLower}, ${tickUpper}) = 1 NESS between ${pLo.toFixed(4)} and ${pHi.toFixed(4)} USDN`);
      log("  position NFT:", nft.publicKey.toBase58());
      log("  tx:", chain.explorerTx(sig));
      break;
    }

    // ---------------- 5. swap from the wallet ----------------
    case "swap": {
      const pool = await loadPool(chain, store);
      const nessIs0 = pool.mint0.equals(nessMint);
      const side = (args[1] ?? "NESS").toUpperCase();
      if (side !== "NESS" && side !== "USDN") throw new Error("Usage: swap <amount> <NESS|USDN> [slippage%]");
      const slippagePct = Number(args[2] ?? "3");
      const inputIsNess = side === "NESS";
      const zeroForOne = inputIsNess === nessIs0;
      const decIn = inputIsNess ? NESS_DECIMALS : USDN_DECIMALS;
      const decOut = inputIsNess ? USDN_DECIMALS : NESS_DECIMALS;
      const amountIn = toRaw(args[0] ?? "10", decIn);
      const cfgAcc = await chain.getAccount(pool.ammConfig);
      const cfg = R.parseAmmConfig(pool.ammConfig, cfgAcc!.data);
      const spot = R.quoteSpot(pool, zeroForOne, amountIn, cfg.tradeFeeRate);
      const minOut = (spot * BigInt(Math.round((100 - slippagePct) * 100))) / 10000n;
      const tp0 = await tokenProgramOf(chain, pool.mint0);
      const tp1 = await tokenProgramOf(chain, pool.mint1);
      const acc0 = R.ata(wallet.publicKey, pool.mint0, tp0);
      const acc1 = R.ata(wallet.publicKey, pool.mint1, tp1);
      const [inAcc, outAcc] = zeroForOne ? [acc0, acc1] : [acc1, acc0];
      const before = await tokenBalance(chain, outAcc);
      const priceBefore = R.sqrtPriceX64ToPrice(pool.sqrtPriceX64, pool.decimals0, pool.decimals1);
      log(`\nSwap ${ui(amountIn, decIn)} ${side}: spot quote ${ui(spot, decOut)}, minimum accepted ${ui(minOut, decOut)} (slippage ${slippagePct}%)`);
      let sig: string;
      try {
        sig = await chain.send(
        [
          createAssociatedTokenAccountIdempotentInstruction(wallet.publicKey, acc0, wallet.publicKey, pool.mint0, tp0),
          createAssociatedTokenAccountIdempotentInstruction(wallet.publicKey, acc1, wallet.publicKey, pool.mint1, tp1),
          R.swapIx({ payer: wallet.publicKey, pool, inputAccount: inAcc, outputAccount: outAcc, zeroForOne, amountIn, minAmountOut: minOut }),
        ],
        [wallet]
        );
      } catch (e: any) {
        if (String(e.message).includes("TooLittleOutputReceived") || String(e.message).includes("0x1782")) {
          log("  REJECTED by Raydium: TooLittleOutputReceived — the price impact is bigger than the allowed slippage.");
          log("  Nothing was swapped. Use a smaller amount or a larger slippage.");
          return "rejected";
        }
        throw e;
      }
      const got = (await tokenBalance(chain, outAcc)) - before;
      const after = await loadPool(chain, store);
      const priceAfter = R.sqrtPriceX64ToPrice(after.sqrtPriceX64, after.decimals0, after.decimals1);
      const nessPx = (p: number) => (nessIs0 ? p : 1 / p);
      const impact = (1 - Number(got) / Number(spot)) * 100;
      log(`  Swapped -> ${ui(got, decOut)} ${inputIsNess ? "USDN" : "NESS"} (price impact ${impact.toFixed(2)}% vs spot)`);
      log(`  price: 1 NESS = ${nessPx(priceBefore).toFixed(6)} -> ${nessPx(priceAfter).toFixed(6)} USDN`);
      log("  tx:", chain.explorerTx(sig));
      break;
    }

    // ---------------- 6. show ----------------
    case "show": {
      log("\nNESS mint:", nessMint.toBase58());
      log("USDN mint:", state.usdnMint ?? "(not created)");
      if (!state.pool) {
        log("Pool: (not created)");
        break;
      }
      const pool = await loadPool(chain, store);
      const nessIs0 = pool.mint0.equals(nessMint);
      const cfg = R.parseAmmConfig(pool.ammConfig, (await chain.getAccount(pool.ammConfig))!.data);
      const price = R.sqrtPriceX64ToPrice(pool.sqrtPriceX64, pool.decimals0, pool.decimals1);
      const v0 = ui(await tokenBalance(chain, pool.vault0), pool.decimals0);
      const v1 = ui(await tokenBalance(chain, pool.vault1), pool.decimals1);
      const [nessName, usdnName] = nessIs0 ? ["token0", "token1"] : ["token1", "token0"];
      log("\nPool:", pool.address.toBase58());
      log(`  NESS = ${nessName}, USDN = ${usdnName}; fee ${(cfg.tradeFeeRate / 1e4).toFixed(2)}%, tick spacing ${pool.tickSpacing}`);
      log(`  price: 1 NESS = ${(nessIs0 ? price : 1 / price).toFixed(6)} USDN   (tick ${pool.tickCurrent})`);
      log(`  active liquidity L = ${pool.liquidity}`);
      log(`  pool vaults: ${nessIs0 ? v0 : v1} NESS, ${nessIs0 ? v1 : v0} USDN`);
      log(`  initialized tick arrays: ${R.initializedTickArrays(pool).join(", ") || "none"}`);
      if (state.seedPositionNft) {
        const pp = await chain.getAccount(R.personalPositionPda(new PublicKey(state.seedPositionNft)));
        if (pp) {
          const p = R.parsePersonalPosition(pp.data);
          const amt = R.positionAmounts(pool, p.liquidity, p.tickLower, p.tickUpper);
          const inRange = pool.tickCurrent >= p.tickLower && pool.tickCurrent < p.tickUpper;
          log(`\nMy position (NFT ${state.seedPositionNft}):`);
          log(`  ticks [${p.tickLower}, ${p.tickUpper}) ${inRange ? "— in range, earning fees" : "— OUT OF RANGE"}`);
          log(`  liquidity ${p.liquidity}; now holds ≈ ${(nessIs0 ? amt.amount0 : amt.amount1).toFixed(4)} NESS + ${(nessIs0 ? amt.amount1 : amt.amount0).toFixed(4)} USDN`);
        }
      }
      log("\nExplorer:", chain.explorerAddress(pool.address));
      break;
    }

    default:
      throw new Error(`Unknown command '${cmd}'. Use: token | configs | create | seed | swap | show`);
  }
}

if (require.main === module) {
  const [cmd = "show", ...args] = process.argv.slice(2);
  run(cmd, args, new DevnetChain(), loadWallet(), new PoolStore(path.join(__dirname, "pool.json"))).catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
