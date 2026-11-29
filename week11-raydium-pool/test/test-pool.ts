// Local end-to-end test of pool.ts against the real Raydium CLMM program (built from source) in LiteSVM.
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
import { createInitializeInstruction, pack } from "@solana/spl-token-metadata";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import * as R from "../raydium";
import { LiteChain } from "./litechain";
import { run, PoolStore } from "../pool";

const RAYDIUM_SO = process.env.RAYDIUM_SO ?? "/tmp/rclmm/target/deploy/raydium_clmm.so";

export async function setupRaydium(chain: LiteChain) {
  chain.addProgram(R.CLMM_PROGRAM_ID, RAYDIUM_SO);
  // fee tiers like devnet: (index, tick spacing, trade fee in 1e-6)
  for (const [index, spacing, fee] of [
    [0, 1, 100],
    [1, 10, 500],
    [2, 60, 2500],
  ]) {
    const d = Buffer.alloc(117);
    Buffer.from(R.DISCRIMINATORS.ammConfig).copy(d, 0);
    const [addr, bump] = PublicKey.findProgramAddressSync(
      [Buffer.from("amm_config"), Buffer.from([index >> 8, index & 255])],
      R.CLMM_PROGRAM_ID
    );
    d[8] = bump;
    d.writeUInt16LE(index, 9);
    d.writeUInt32LE(120000, 43); // protocol fee rate
    d.writeUInt32LE(fee, 47);
    d.writeUInt16LE(spacing, 51);
    d.writeUInt32LE(40000, 53); // fund fee rate
    chain.setAccount(addr, R.CLMM_PROGRAM_ID, d);
  }
}

/** Token-2022 mint with metadata, like NESS from week 7 */
export async function createMetadataMint(chain: LiteChain, payer: Keypair, decimals: number, name: string, symbol: string, amount: bigint) {
  const kp = Keypair.generate();
  const mint = kp.publicKey;
  const meta = { name, symbol, uri: "https://example.com/m.json" };
  const mintLen = getMintLen([ExtensionType.MetadataPointer]);
  const metaLen = TYPE_SIZE + LENGTH_SIZE + pack({ updateAuthority: payer.publicKey, mint, ...meta, additionalMetadata: [] }).length;
  const ataAddr = R.ata(payer.publicKey, mint, R.TOKEN_2022_PROGRAM_ID);
  await chain.send(
    [
      SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint, space: mintLen, lamports: await chain.rent(mintLen + metaLen), programId: R.TOKEN_2022_PROGRAM_ID }),
      createInitializeMetadataPointerInstruction(mint, payer.publicKey, mint, R.TOKEN_2022_PROGRAM_ID),
      createInitializeMintInstruction(mint, decimals, payer.publicKey, null, R.TOKEN_2022_PROGRAM_ID),
      createInitializeInstruction({ programId: R.TOKEN_2022_PROGRAM_ID, metadata: mint, updateAuthority: payer.publicKey, mint, mintAuthority: payer.publicKey, ...meta }),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ataAddr, payer.publicKey, mint, R.TOKEN_2022_PROGRAM_ID),
      createMintToInstruction(mint, ataAddr, payer.publicKey, amount, [], R.TOKEN_2022_PROGRAM_ID),
    ],
    [payer, kp]
  );
  return mint;
}

async function main() {
  const chain = new LiteChain();
  await setupRaydium(chain);
  const admin = Keypair.generate();
  chain.airdrop(admin.publicKey, 100);
  const ness = await createMetadataMint(chain, admin, 9, "Ness Coin", "NESS", 1000n * 10n ** 9n);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "w11-")), "pool.json");
  const store = new PoolStore(file);
  const step = async (cmd: string, ...args: string[]) => {
    console.log(`\n===== ${cmd} ${args.join(" ")} =====`);
    const r = await run(cmd, args, chain, admin, store, ness);
    if (r === "rejected") throw new Error("unexpected rejection");
  };
  await step("token");
  await step("configs");
  await step("create", "0.5");
  await step("seed", "400");
  await step("show");
  await step("swap", "10", "NESS");
  await step("swap", "3", "USDN");
  console.log("\n(expected rejection: 0.2% slippage is too tight for this trade)");
  const r = await run("swap", ["20", "NESS", "0.2"], chain, admin, store, ness);
  if (r !== "rejected") throw new Error("tight slippage swap should have been rejected");
  await step("swap", "50", "NESS", "10");
  await step("show");
  console.log("\nALL WEEK 11 STEPS PASSED");
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
