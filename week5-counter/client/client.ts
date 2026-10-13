// Week 5: Anchor Counter client — initialize, increment x2, decrement, fetch state
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { Keypair, Connection, clusterApiUrl } from "@solana/web3.js";
import * as fs from "fs";
import * as os from "os";
import idl from "../target/idl/week5_counter.json";
import type { Week5Counter } from "../target/types/week5_counter";

const WALLET_PATH =
  process.env.WALLET ?? `${os.homedir()}/.config/solana/week4.json`;

const tx = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

async function main() {
  const payer = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_PATH, "utf-8")))
  );
  const connection = new Connection(clusterApiUrl("devnet"), "confirmed");
  const provider = new anchor.AnchorProvider(
    connection,
    new anchor.Wallet(payer),
    { commitment: "confirmed" }
  );
  anchor.setProvider(provider);

  const program = new Program<Week5Counter>(idl as Week5Counter, provider);
  console.log("Program:", program.programId.toBase58());
  console.log("Wallet: ", payer.publicKey.toBase58());

  // New account that will hold the counter state
  const counter = Keypair.generate();

  const initSig = await program.methods
    .initialize()
    .accounts({ counter: counter.publicKey, user: payer.publicKey })
    .signers([counter])
    .rpc();
  console.log("\ninitialize:", tx(initSig));
  let state = await program.account.counter.fetch(counter.publicKey);
  console.log("  count =", state.count.toString());

  for (let i = 0; i < 2; i++) {
    const sig = await program.methods
      .increment()
      .accounts({ counter: counter.publicKey })
      .rpc();
    state = await program.account.counter.fetch(counter.publicKey);
    console.log("\nincrement:", tx(sig));
    console.log("  count =", state.count.toString());
  }

  const decSig = await program.methods
    .decrement()
    .accounts({ counter: counter.publicKey })
    .rpc();
  state = await program.account.counter.fetch(counter.publicKey);
  console.log("\ndecrement:", tx(decSig));
  console.log("  count =", state.count.toString());
  console.log("  authority =", state.authority.toBase58());

  console.log(
    "\nCounter account:",
    `https://explorer.solana.com/address/${counter.publicKey.toBase58()}?cluster=devnet`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
