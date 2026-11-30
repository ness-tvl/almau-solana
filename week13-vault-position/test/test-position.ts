// Local end-to-end test: vault position lifecycle on the real Raydium CLMM in LiteSVM.
// open in range -> trades earn fees -> collect -> price leaves range -> rebalance -> close -> recall
import { Keypair } from "@solana/web3.js";
import * as path from "path";
import { setupAll } from "../../week12-vault-swap/test/test-strategy";
import { run as poolRun, PoolStore } from "../../week11-raydium-pool/pool";
import { run as strategyRun } from "../strategy";
import { run } from "../position";
import { VaultClient, loadIdl } from "../vault";

async function main() {
  const env = await setupAll({ vaultSo: path.join(__dirname, "../target/deploy/week8_vault.so") });
  const ctx = { ...env.ctx, client: new VaultClient(loadIdl(path.join(__dirname, "../target/idl/week8_vault.json"))) };
  const step = async (fn: (c: string, a: string[], x: any) => Promise<unknown>, cmd: string, ...args: string[]) => {
    console.log(`\n===== ${cmd} ${args.join(" ")} =====`);
    const r = await fn(cmd, args, ctx);
    if (r === "rejected") throw new Error("unexpected rejection");
  };
  // week 12 preparation: strategy holds both tokens
  await step(strategyRun as any, "init");
  await step(strategyRun as any, "allocate", "100");
  await step(strategyRun as any, "swap", "30", "NESS", "5");

  await step(run, "fund", "1");
  await step(run, "open", "10");

  // other traders use the pool -> the position earns fees
  const store = new PoolStore("/dev/null");
  (store as any).load = () => ({ pool: ctx.poolAddress.toBase58(), usdnMint: "" });
  const trader = env.admin;
  const quiet = console.log;
  for (let i = 0; i < 3; i++) {
    console.log = () => {};
    await poolRun("swap", ["15", "NESS", "10"], env.chain, trader, store, env.ness);
    await poolRun("swap", ["7", "USDN", "10"], env.chain, trader, store, env.ness);
    console.log = quiet;
  }
  await step(run, "collect");
  await step(run, "rebalance", "10");

  // a big sell pushes the price out of the vault's range
  console.log = () => {};
  await poolRun("swap", ["120", "NESS", "60"], env.chain, trader, store, env.ness);
  console.log = quiet;
  await step(run, "show");
  await step(run, "rebalance", "10");
  await step(run, "close");
  await step(strategyRun as any, "recall", "50");
  await step(run, "show");

  // non-admin cannot touch the position
  const intruder = Keypair.generate();
  env.chain.airdrop(intruder.publicKey, 1);
  let blocked = false;
  try {
    await run("open", ["10"], { ...ctx, admin: intruder });
  } catch (e: any) {
    blocked = /Unauthorized|0x1770/.test(String(e.message));
  }
  if (!blocked) throw new Error("non-admin open must fail");
  console.log("\nNon-admin open rejected (Unauthorized) ✔");
  console.log("\nALL WEEK 13 STEPS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
