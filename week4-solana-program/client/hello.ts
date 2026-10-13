// Week 4: call the deployed native Solana program and print its logs
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  clusterApiUrl,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import * as fs from "fs";
import * as os from "os";

const WALLET_PATH =
  process.env.WALLET ?? `${os.homedir()}/.config/solana/week4.json`;
const PROGRAM_ID = process.argv[2];

async function main() {
  if (!PROGRAM_ID) {
    console.error("Usage: npx ts-node hello.ts <PROGRAM_ID>");
    process.exit(1);
  }
  const connection = new Connection(clusterApiUrl("devnet"), "confirmed");
  const payer = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_PATH, "utf-8")))
  );

  const ix = new TransactionInstruction({
    programId: new PublicKey(PROGRAM_ID),
    keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }],
    data: Buffer.from("AlmaU week 4", "utf-8"),
  });

  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [payer]);
  console.log("tx:", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);

  const tx = await connection.getTransaction(sig, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  console.log("\nProgram logs:");
  tx?.meta?.logMessages?.forEach((l) => console.log("  " + l));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
