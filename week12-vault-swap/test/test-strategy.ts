// Local end-to-end test: vault program (this week's build) + real Raydium CLMM in LiteSVM.
// deposit -> attach pool -> allocate -> vault swaps both ways -> tight slippage rejected -> recall -> withdraw
import { Keypair, PublicKey } from "@solana/web3.js";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import { LiteChain } from "../../week11-raydium-pool/test/litechain";
import { setupRaydium, createMetadataMint } from "../../week11-raydium-pool/test/test-pool";
import { run as poolRun, PoolStore } from "../../week11-raydium-pool/pool";
import * as R from "../raydium";
import { tokenBalance, ui } from "../chain";
import { VaultClient, loadIdl, vaultAddresses, VAULT_PROGRAM_ID, SYSTEM, BN } from "../vault";
import { run, Ctx } from "../strategy";

const VAULT_SO = process.env.VAULT_SO ?? path.join(__dirname, "../target/deploy/week8_vault.so");

export async function setupVault(chain: LiteChain, admin: Keypair, client: VaultClient, ness: PublicKey, depositNess: bigint) {
  const a = vaultAddresses(ness);
  await chain.send(
    [
      client.ix(
        "initialize_vault",
        { admin: admin.publicKey, underlyingMint: ness, vault: a.vault, shareMint: a.shareMint, vaultTokenAccount: a.vaultTokens, tokenProgram: R.TOKEN_2022_PROGRAM_ID, systemProgram: SYSTEM },
        { deposit_cap: new BN("1000000000000000"), fee_bps: 100 }
      ),
    ],
    [admin]
  );
  await chain.send(
    [
      client.ix(
        "deposit",
        {
          user: admin.publicKey,
          vault: a.vault,
          underlyingMint: ness,
          shareMint: a.shareMint,
          vaultTokenAccount: a.vaultTokens,
          userTokenAccount: R.ata(admin.publicKey, ness, R.TOKEN_2022_PROGRAM_ID),
          userShareAccount: R.ata(admin.publicKey, a.shareMint, R.TOKEN_2022_PROGRAM_ID),
          position: a.position(admin.publicKey),
          tokenProgram: R.TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: R.ATA_PROGRAM_ID,
          systemProgram: SYSTEM,
        },
        { amount: new BN(depositNess.toString()) }
      ),
    ],
    [admin]
  );
  return a;
}

export async function setupAll(opts: { vaultSo: string }) {
  const chain = new LiteChain();
  await setupRaydium(chain);
  chain.addProgram(VAULT_PROGRAM_ID, opts.vaultSo);
  const admin = Keypair.generate();
  chain.airdrop(admin.publicKey, 100);
  const ness = await createMetadataMint(chain, admin, 9, "Ness Coin", "NESS", 2000n * 10n ** 9n);
  const store = new PoolStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "w12-")), "pool.json"));
  const quiet = console.log;
  console.log = () => {};
  for (const [c, ...args] of [["token"], ["create", "0.5"], ["seed", "400"]]) await poolRun(c, args, chain, admin, store, ness);
  console.log = quiet;
  const client = new VaultClient(loadIdl(path.join(__dirname, "../target/idl/week8_vault.json")));
  const a = await setupVault(chain, admin, client, ness, 150n * 10n ** 9n);
  const ctx: Ctx = { chain, admin, client, underlying: ness, poolAddress: new PublicKey(store.load().pool!) };
  return { chain, admin, client, ness, ctx, a };
}

async function main() {
  const { chain, admin, client, ctx, a } = await setupAll({ vaultSo: VAULT_SO });
  const step = async (cmd: string, ...args: string[]) => {
    console.log(`\n===== ${cmd} ${args.join(" ")} =====`);
    const r = await run(cmd, args, ctx);
    if (r === "rejected") throw new Error("unexpected rejection");
  };
  await step("show");
  await step("init");
  await step("allocate", "60");
  await step("swap", "20", "NESS");
  await step("swap", "4", "USDN");
  console.log("\n(expected rejection: 0.1% slippage)");
  if ((await run("swap", ["20", "NESS", "0.1"], ctx)) !== "rejected") throw new Error("tight slippage swap must be rejected");

  // a non-admin cannot make the vault swap
  const intruder = Keypair.generate();
  chain.airdrop(intruder.publicKey, 1);
  let blocked = false;
  try {
    await run("swap", ["1", "NESS"], { ...ctx, admin: intruder });
  } catch (e: any) {
    blocked = /Unauthorized|0x1770|ConstraintHasOne|2001/.test(String(e.message));
  }
  if (!blocked) throw new Error("non-admin swap must fail");
  console.log("\nNon-admin swap rejected (Unauthorized) ✔");

  await step("recall", "30");
  await step("show");

  // users can still withdraw from the liquid part
  const before = await tokenBalance(chain, R.ata(admin.publicKey, ctx.underlying, R.TOKEN_2022_PROGRAM_ID));
  await chain.send(
    [
      client.ix(
        "withdraw",
        {
          user: admin.publicKey,
          vault: a.vault,
          underlyingMint: ctx.underlying,
          shareMint: a.shareMint,
          vaultTokenAccount: a.vaultTokens,
          userTokenAccount: R.ata(admin.publicKey, ctx.underlying, R.TOKEN_2022_PROGRAM_ID),
          userShareAccount: R.ata(admin.publicKey, a.shareMint, R.TOKEN_2022_PROGRAM_ID),
          position: a.position(admin.publicKey),
          tokenProgram: R.TOKEN_2022_PROGRAM_ID,
          systemProgram: SYSTEM,
        },
        { shares: new BN((10n * 10n ** 9n).toString()) }
      ),
    ],
    [admin]
  );
  const after = await tokenBalance(chain, R.ata(admin.publicKey, ctx.underlying, R.TOKEN_2022_PROGRAM_ID));
  console.log(`\nWithdraw 10 shares after the strategy ran -> ${ui(after - before, 9)} NESS ✔`);
  console.log("\nALL WEEK 12 STEPS PASSED");
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
