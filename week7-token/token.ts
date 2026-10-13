// Week 7: SPL Token-2022 with Metadata extension — create, mint, transfer, read metadata
import {
  Connection,
  Keypair,
  SystemProgram,
  Transaction,
  clusterApiUrl,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  createInitializeMetadataPointerInstruction,
  createInitializeMintInstruction,
  getMintLen,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  transferChecked,
  getTokenMetadata,
  getAccount,
  LENGTH_SIZE,
  TYPE_SIZE,
} from "@solana/spl-token";
import {
  createInitializeInstruction,
  createUpdateFieldInstruction,
  pack,
  TokenMetadata,
} from "@solana/spl-token-metadata";
import * as fs from "fs";
import * as os from "os";

const WALLET_PATH =
  process.env.WALLET ?? `${os.homedir()}/.config/solana/week4.json`;
const DECIMALS = 9;

function loadKeypair(path: string): Keypair {
  const secret = JSON.parse(fs.readFileSync(path, "utf-8"));
  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

const explorer = (kind: "tx" | "address", id: string) =>
  `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;

async function main() {
  const connection = new Connection(clusterApiUrl("devnet"), "confirmed");
  const payer = loadKeypair(WALLET_PATH);
  console.log("Payer:", payer.publicKey.toBase58());

  // 1. Mint keypair + metadata
  const mintKeypair = Keypair.generate();
  const mint = mintKeypair.publicKey;

  const metadata: TokenMetadata = {
    updateAuthority: payer.publicKey,
    mint,
    name: "Ness Coin",
    symbol: "NESS",
    uri: "https://raw.githubusercontent.com/solana-developers/opos-asset/main/assets/DeveloperPortal/metadata.json",
    additionalMetadata: [["course", "AlmaU Solana Week 7"]],
  };

  // 2. Space: mint + MetadataPointer extension; metadata itself is reallocated later,
  //    but rent must be prepaid for the full size.
  const mintLen = getMintLen([ExtensionType.MetadataPointer]);
  const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack(metadata).length;
  const lamports = await connection.getMinimumBalanceForRentExemption(
    mintLen + metadataLen
  );

  // 3. Create mint with metadata in a single transaction
  const createTx = new Transaction().add(
    SystemProgram.createAccount({
      fromPubkey: payer.publicKey,
      newAccountPubkey: mint,
      space: mintLen,
      lamports,
      programId: TOKEN_2022_PROGRAM_ID,
    }),
    createInitializeMetadataPointerInstruction(
      mint,
      payer.publicKey,
      mint, // metadata is stored in the mint account itself
      TOKEN_2022_PROGRAM_ID
    ),
    createInitializeMintInstruction(
      mint,
      DECIMALS,
      payer.publicKey,
      null,
      TOKEN_2022_PROGRAM_ID
    ),
    createInitializeInstruction({
      programId: TOKEN_2022_PROGRAM_ID,
      metadata: mint,
      updateAuthority: payer.publicKey,
      mint,
      mintAuthority: payer.publicKey,
      name: metadata.name,
      symbol: metadata.symbol,
      uri: metadata.uri,
    }),
    createUpdateFieldInstruction({
      programId: TOKEN_2022_PROGRAM_ID,
      metadata: mint,
      updateAuthority: payer.publicKey,
      field: metadata.additionalMetadata[0][0],
      value: metadata.additionalMetadata[0][1],
    })
  );
  const createSig = await sendAndConfirmTransaction(connection, createTx, [
    payer,
    mintKeypair,
  ]);
  console.log("\n[1] Mint created:", mint.toBase58());
  console.log("    tx:", explorer("tx", createSig));

  // 4. Associated token account for payer + mint 1000 tokens
  const payerAta = await getOrCreateAssociatedTokenAccount(
    connection,
    payer,
    mint,
    payer.publicKey,
    false,
    "confirmed",
    undefined,
    TOKEN_2022_PROGRAM_ID
  );
  const mintSig = await mintTo(
    connection,
    payer,
    mint,
    payerAta.address,
    payer,
    1000n * 10n ** BigInt(DECIMALS),
    [],
    undefined,
    TOKEN_2022_PROGRAM_ID
  );
  console.log("\n[2] Minted 1000 NESS to", payerAta.address.toBase58());
  console.log("    tx:", explorer("tx", mintSig));

  // 5. Transfer 100 tokens to a new recipient wallet
  const recipient = Keypair.generate().publicKey;
  const recipientAta = await getOrCreateAssociatedTokenAccount(
    connection,
    payer,
    mint,
    recipient,
    false,
    "confirmed",
    undefined,
    TOKEN_2022_PROGRAM_ID
  );
  const transferSig = await transferChecked(
    connection,
    payer,
    payerAta.address,
    mint,
    recipientAta.address,
    payer,
    100n * 10n ** BigInt(DECIMALS),
    DECIMALS,
    [],
    undefined,
    TOKEN_2022_PROGRAM_ID
  );
  console.log("\n[3] Transferred 100 NESS to", recipient.toBase58());
  console.log("    tx:", explorer("tx", transferSig));

  // 6. Read back balances and on-chain metadata
  const fmt = (amount: bigint) => Number(amount) / 10 ** DECIMALS;
  const senderAcc = await getAccount(connection, payerAta.address, "confirmed", TOKEN_2022_PROGRAM_ID);
  const recipientAcc = await getAccount(connection, recipientAta.address, "confirmed", TOKEN_2022_PROGRAM_ID);
  console.log("\n[4] Balances:");
  console.log("    sender:   ", fmt(senderAcc.amount));
  console.log("    recipient:", fmt(recipientAcc.amount));

  const onchain = await getTokenMetadata(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
  console.log("\n[5] On-chain metadata:");
  console.log("    name:  ", onchain?.name);
  console.log("    symbol:", onchain?.symbol);
  console.log("    uri:   ", onchain?.uri);
  console.log("    extra: ", onchain?.additionalMetadata);

  console.log("\nMint in Explorer:", explorer("address", mint.toBase58()));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
