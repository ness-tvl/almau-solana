// Week 12: the vault swaps through the Raydium CLMM pool from week 11 (CPI signed by the vault's authority PDA)
//
//   npx ts-node strategy.ts init                         # attach the NESS/USDN pool to the vault (Strategy PDA)
//   npx ts-node strategy.ts allocate <NESS>              # move NESS from the vault's liquid account to the strategy
//   npx ts-node strategy.ts swap <amount> <NESS|USDN> [slippage%=3]   # vault swaps via Raydium with a minimum output
//   npx ts-node strategy.ts recall <NESS>                # move NESS back to the vault (so users can withdraw)
//   npx ts-node strategy.ts show
//
// Admin-only instructions: only the vault admin (your wallet) can call them.
import { Keypair, PublicKey } from "@solana/web3.js";
import * as path from "path";
import * as fs from "fs";
import * as R from "./raydium";
import { Chain, DevnetChain, loadWallet, tokenBalance, toRaw, ui } from "./chain";
import { VaultClient, loadIdl, vaultAddresses, NESS_MINT, SYSTEM, BN } from "./vault";

const POOL_FILE = process.env.POOL_FILE ?? path.join(__dirname, "../week11-raydium-pool/pool.json");
const log = (...a: unknown[]) => console.log(...a);

export interface Ctx {
  chain: Chain;
  admin: Keypair;
  client: VaultClient;
  underlying: PublicKey; // NESS
  poolAddress: PublicKey;
}

async function loadPool(ctx: Ctx) {
  const acc = await ctx.chain.getAccount(ctx.poolAddress);
  if (!acc) throw new Error("Pool not found");
  return R.parsePool(ctx.poolAddress, acc.data);
}

async function loadStrategy(ctx: Ctx) {
  const a = vaultAddresses(ctx.underlying);
  const acc = await ctx.chain.getAccount(a.strategy);
  return acc ? ctx.client.decode("Strategy", acc.data) : null;
}

export async function run(cmd: string, args: string[], ctx: Ctx): Promise<string | void> {
  const { chain, admin, client } = ctx;
  const a = vaultAddresses(ctx.underlying);
  const pool = await loadPool(ctx);
  const underlyingIs0 = pool.mint0.equals(ctx.underlying);
  const nessDec = underlyingIs0 ? pool.decimals0 : pool.decimals1;
  const usdnDec = underlyingIs0 ? pool.decimals1 : pool.decimals0;
  const tp0 = (await chain.getAccount(pool.mint0))!.owner;
  const tp1 = (await chain.getAccount(pool.mint1))!.owner;
  const account0 = R.ata(a.authority, pool.mint0, tp0);
  const account1 = R.ata(a.authority, pool.mint1, tp1);
  const nessAccount = underlyingIs0 ? account0 : account1;
  const usdnAccount = underlyingIs0 ? account1 : account0;
  const underlyingTokenProgram = underlyingIs0 ? tp0 : tp1;

  switch (cmd) {
    case "init": {
      const sig = await chain.send(
        [
          client.ix("init_strategy", {
            admin: admin.publicKey,
            vault: a.vault,
            strategy: a.strategy,
            authority: a.authority,
            poolState: pool.address,
            mint0: pool.mint0,
            mint1: pool.mint1,
            account0,
            account1,
            tokenProgram0: tp0,
            tokenProgram1: tp1,
            associatedTokenProgram: R.ATA_PROGRAM_ID,
            systemProgram: SYSTEM,
          }),
        ],
        [admin]
      );
      log("\nStrategy attached to the vault");
      log("  strategy PDA: ", a.strategy.toBase58());
      log("  authority PDA:", a.authority.toBase58(), "(owns the strategy token accounts)");
      log("  NESS account: ", nessAccount.toBase58());
      log("  USDN account: ", usdnAccount.toBase58());
      log("  pool:         ", pool.address.toBase58());
      log("  tx:", chain.explorerTx(sig));
      break;
    }

    case "allocate":
    case "recall": {
      const amount = toRaw(args[0] ?? "", nessDec);
      const accounts: Record<string, PublicKey> = {
        admin: admin.publicKey,
        vault: a.vault,
        strategy: a.strategy,
        underlyingMint: ctx.underlying,
        vaultTokenAccount: a.vaultTokens,
        strategyUnderlyingAccount: nessAccount,
        tokenProgram: underlyingTokenProgram,
      };
      if (cmd === "recall") accounts.authority = a.authority;
      const sig = await chain.send([client.ix(cmd, accounts, { amount: new BN(amount.toString()) })], [admin]);
      log(`\n${cmd === "allocate" ? "Allocated" : "Recalled"} ${ui(amount, nessDec)} NESS ${cmd === "allocate" ? "vault -> strategy" : "strategy -> vault"}`);
      log("  tx:", chain.explorerTx(sig));
      break;
    }

    case "swap": {
      const side = (args[1] ?? "NESS").toUpperCase();
      if (side !== "NESS" && side !== "USDN") throw new Error("Usage: swap <amount> <NESS|USDN> [slippage%]");
      const slippagePct = Number(args[2] ?? "3");
      const inputIsNess = side === "NESS";
      const inputIs0 = inputIsNess === underlyingIs0;
      const decIn = inputIsNess ? nessDec : usdnDec;
      const decOut = inputIsNess ? usdnDec : nessDec;
      const amountIn = toRaw(args[0] ?? "", decIn);
      const cfg = R.parseAmmConfig(pool.ammConfig, (await chain.getAccount(pool.ammConfig))!.data);
      const spot = R.quoteSpot(pool, inputIs0, amountIn, cfg.tradeFeeRate);
      const minOut = (spot * BigInt(Math.round((100 - slippagePct) * 100))) / 10000n;
      const outAcc = inputIsNess ? usdnAccount : nessAccount;
      const before = await tokenBalance(chain, outAcc);
      const remaining = [
        { pubkey: R.bitmapExtensionPda(pool.address), isSigner: false, isWritable: true },
        ...R.swapTickArrays(pool, inputIs0).map((k) => ({ pubkey: k, isSigner: false, isWritable: true })),
      ];
      log(`\nVault swap ${ui(amountIn, decIn)} ${side}: spot quote ${ui(spot, decOut)}, minimum ${ui(minOut, decOut)} (slippage ${slippagePct}%)`);
      let sig: string;
      try {
        sig = await chain.send(
          [
            client.ix(
              "swap",
              {
                admin: admin.publicKey,
                vault: a.vault,
                strategy: a.strategy,
                authority: a.authority,
                clmmProgram: R.CLMM_PROGRAM_ID,
                ammConfig: pool.ammConfig,
                poolState: pool.address,
                account0,
                account1,
                poolVault0: pool.vault0,
                poolVault1: pool.vault1,
                observationState: pool.observation,
                tokenProgram: R.TOKEN_PROGRAM_ID,
                tokenProgram2022: R.TOKEN_2022_PROGRAM_ID,
                memoProgram: R.MEMO_PROGRAM_ID,
                mint0: pool.mint0,
                mint1: pool.mint1,
              },
              { amount_in: new BN(amountIn.toString()), min_amount_out: new BN(minOut.toString()), input_is_0: inputIs0 },
              remaining
            ),
          ],
          [admin]
        );
      } catch (e: any) {
        const m = String(e.message);
        if (m.includes("TooLittleOutputReceived") || m.includes("0x1782") || m.includes("SlippageExceeded")) {
          log("  REJECTED: the pool would return less than the minimum (slippage protection). Nothing was swapped.");
          return "rejected";
        }
        throw e;
      }
      const got = (await tokenBalance(chain, outAcc)) - before;
      const after = await loadPool(ctx);
      const p = (x: R.PoolState) => {
        const raw = R.sqrtPriceX64ToPrice(x.sqrtPriceX64, x.decimals0, x.decimals1);
        return underlyingIs0 ? raw : 1 / raw;
      };
      log(`  vault received ${ui(got, decOut)} ${inputIsNess ? "USDN" : "NESS"} (price impact ${((1 - Number(got) / Number(spot)) * 100).toFixed(2)}%)`);
      log(`  pool price: 1 NESS = ${p(pool).toFixed(6)} -> ${p(after).toFixed(6)} USDN`);
      log("  tx:", chain.explorerTx(sig));
      break;
    }

    case "show":
      break;
    default:
      throw new Error(`Unknown command '${cmd}'. Use: init | allocate | swap | recall | show`);
  }

  // ---------- state ----------
  const cfgAcc = await chain.getAccount(a.vault);
  if (!cfgAcc) throw new Error("Vault not initialized");
  const cfg = client.decode("VaultConfig", cfgAcc.data);
  const s = await loadStrategy(ctx);
  const nowPool = await loadPool(ctx);
  const raw = R.sqrtPriceX64ToPrice(nowPool.sqrtPriceX64, nowPool.decimals0, nowPool.decimals1);
  const nessPrice = underlyingIs0 ? raw : 1 / raw;
  const liquid = ui(await tokenBalance(chain, a.vaultTokens), nessDec);
  log("\nVault:", a.vault.toBase58());
  log(`  liquid NESS (for withdrawals): ${liquid}`);
  log(`  total_deposited (book): ${Number(cfg.totalDeposited.toString()) / 10 ** nessDec}   shares: ${Number(cfg.totalShares.toString()) / 10 ** nessDec}`);
  if (!s) {
    log("Strategy: not attached (run: init)");
    return;
  }
  const sNess = ui(await tokenBalance(chain, nessAccount), nessDec);
  const sUsdn = ui(await tokenBalance(chain, usdnAccount), usdnDec);
  log("Strategy:", a.strategy.toBase58());
  log(`  pool: ${s.pool.toBase58()}   price 1 NESS = ${nessPrice.toFixed(6)} USDN`);
  log(`  holds: ${sNess} NESS + ${sUsdn} USDN  (≈ ${(sNess + sUsdn / nessPrice).toFixed(4)} NESS at pool price)`);
  log(`  allocated (net): ${Number(s.allocated.toString()) / 10 ** nessDec} NESS   swaps: ${s.swapCount}`);
  if (!s.positionNftMint.equals(PublicKey.default))
    log(`  CLMM position: NFT ${s.positionNftMint.toBase58()} ticks [${s.tickLower}, ${s.tickUpper}) liquidity ${s.liquidity}`);
}

export function devnetCtx(): Ctx {
  if (!fs.existsSync(POOL_FILE)) throw new Error(`Pool file not found: ${POOL_FILE} (run week 11 first)`);
  const pool = JSON.parse(fs.readFileSync(POOL_FILE, "utf-8"));
  return { chain: new DevnetChain(), admin: loadWallet(), client: new VaultClient(loadIdl()), underlying: NESS_MINT, poolAddress: new PublicKey(pool.pool) };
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
