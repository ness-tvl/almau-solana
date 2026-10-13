// Week 6: on-chain profile on a PDA — create / read / update / delete
// Usage:
//   npx ts-node client/client.ts create "ilya" "CEO of BudgetSnap"
//   npx ts-node client/client.ts show
//   npx ts-node client/client.ts update "ilya_k" "Backend dev, Solana learner"
//   npx ts-node client/client.ts delete
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { Keypair, Connection, PublicKey, clusterApiUrl } from "@solana/web3.js";
import * as fs from "fs";
import * as os from "os";
import idl from "../target/idl/week6_profile.json";
import type { Week6Profile } from "../target/types/week6_profile";

const WALLET_PATH =
  process.env.WALLET ?? `${os.homedir()}/.config/solana/week4.json`;

const txUrl = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

async function main() {
  const [cmd = "show", username = "", bio = ""] = process.argv.slice(2);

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
  const program = new Program<Week6Profile>(idl as Week6Profile, provider);

  // Same derivation as seeds = [b"profile", user.key().as_ref()] in the program
  const [profilePda, bump] = PublicKey.findProgramAddressSync(
    [Buffer.from("profile"), payer.publicKey.toBuffer()],
    program.programId
  );
  console.log("Wallet:     ", payer.publicKey.toBase58());
  console.log("Profile PDA:", profilePda.toBase58(), "(bump", bump + ")");

  switch (cmd) {
    case "create": {
      const sig = await program.methods
        .createProfile(username, bio)
        .accounts({ user: payer.publicKey })
        .rpc();
      console.log("\ncreate_profile:", txUrl(sig));
      break;
    }
    case "update": {
      const sig = await program.methods
        .updateProfile(username, bio)
        .accounts({ user: payer.publicKey })
        .rpc();
      console.log("\nupdate_profile:", txUrl(sig));
      break;
    }
    case "delete": {
      const sig = await program.methods
        .deleteProfile()
        .accounts({ user: payer.publicKey })
        .rpc();
      console.log("\ndelete_profile:", txUrl(sig));
      const info = await connection.getAccountInfo(profilePda);
      console.log("PDA exists after delete:", info !== null);
      return;
    }
    case "show":
      break;
    default:
      console.error("Unknown command. Use: create | show | update | delete");
      process.exit(1);
  }

  const p = await program.account.profile.fetchNullable(profilePda);
  if (!p) {
    console.log("\nNo profile yet. Run: create <username> <bio>");
    return;
  }
  console.log("\nOn-chain profile:");
  console.log("  owner:     ", p.owner.toBase58());
  console.log("  username:  ", p.username);
  console.log("  bio:       ", p.bio);
  console.log("  created_at:", new Date(p.createdAt.toNumber() * 1000).toISOString());
  console.log("  updated_at:", new Date(p.updatedAt.toNumber() * 1000).toISOString());
  console.log(
    "\nExplorer:",
    `https://explorer.solana.com/address/${profilePda.toBase58()}?cluster=devnet`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
