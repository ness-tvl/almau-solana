// Week 8: Liquidity Vault skeleton client
// Usage (MINT defaults to Ness Coin from week 7):
//   npx ts-node client/client.ts init   [MINT] [cap_tokens=1000000] [fee_bps=50]
//   npx ts-node client/client.ts show   [MINT]
//   npx ts-node client/client.ts open   [MINT]
//   npx ts-node client/client.ts config [MINT] <cap_tokens|-> <fee_bps|-> <paused true|false|->
//   npx ts-node client/client.ts hack   [MINT]     # non-admin tries update_config -> must fail
//   npx ts-node client/client.ts close  [MINT]
//   npx ts-node client/client.ts deposit [MINT] <amount_tokens>   # week 9
//   npx ts-node client/client.ts withdraw [MINT] <shares|all>      # week 10
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram, clusterApiUrl } from "@solana/web3.js";
import * as fs from "fs";
import * as os from "os";
import idl from "../target/idl/week8_vault.json";

const WALLET_PATH = process.env.WALLET ?? `${os.homedir()}/.config/solana/week4.json`;
const NESS_MINT = "6YFZpZNubXndLAduv2uiPa3LCE3wdSRigtrcLGwojEyZ";

const txUrl = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const addrUrl = (a: PublicKey) => `https://explorer.solana.com/address/${a.toBase58()}?cluster=devnet`;

function isMint(s: string | undefined): boolean {
  if (!s) return false;
  try {
    new PublicKey(s);
    return s.length >= 32;
  } catch {
    return false;
  }
}

async function main() {
  const [cmd = "show", ...rest] = process.argv.slice(2);
  const mintArg = isMint(rest[0]) ? rest.shift()! : NESS_MINT;
  const underlyingMint = new PublicKey(mintArg);

  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_PATH, "utf-8"))));
  const connection = new Connection(clusterApiUrl("devnet"), "confirmed");
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(payer), { commitment: "confirmed" });
  anchor.setProvider(provider);
  const program = new Program(idl as anchor.Idl, provider);
  const methods: any = program.methods;
  const accounts: any = program.account;

  // Underlying mint: owner program (Token or Token-2022) and decimals
  const mintInfo = await connection.getParsedAccountInfo(underlyingMint);
  if (!mintInfo.value) throw new Error(`Mint ${mintArg} not found on devnet`);
  const tokenProgram = mintInfo.value.owner;
  const decimals: number = (mintInfo.value.data as any).parsed.info.decimals;
  const toRaw = (tokens: string) => new anchor.BN(tokens).mul(new anchor.BN(10).pow(new anchor.BN(decimals)));

  // PDAs — same seeds as in lib.rs
  const pid = program.programId;
  const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), underlyingMint.toBuffer()], pid);
  const [shareMint] = PublicKey.findProgramAddressSync([Buffer.from("share"), vault.toBuffer()], pid);
  const [vaultTokens] = PublicKey.findProgramAddressSync([Buffer.from("vault_tokens"), vault.toBuffer()], pid);
  const [position] = PublicKey.findProgramAddressSync(
    [Buffer.from("user"), vault.toBuffer(), payer.publicKey.toBuffer()],
    pid
  );

  const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
  const ata = (owner: PublicKey, mint: PublicKey) =>
    PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];
  const userTokenAccount = ata(payer.publicKey, underlyingMint);
  const userShareAccount = ata(payer.publicKey, shareMint);
  const balanceOf = async (acc: PublicKey) => {
    try {
      return (await connection.getTokenAccountBalance(acc)).value.uiAmountString ?? "0";
    } catch {
      return "0";
    }
  };

  console.log("Program:        ", pid.toBase58());
  console.log("Wallet:         ", payer.publicKey.toBase58());
  console.log("Underlying mint:", underlyingMint.toBase58(), `(decimals ${decimals}, ${tokenProgram.toBase58()})`);
  console.log("Vault PDA:      ", vault.toBase58());
  console.log("Share mint PDA: ", shareMint.toBase58());
  console.log("Vault tokens:   ", vaultTokens.toBase58());
  console.log("Position PDA:   ", position.toBase58());

  switch (cmd) {
    case "init": {
      const cap = rest[0] ?? "1000000";
      const fee = Number(rest[1] ?? 50);
      const sig = await methods
        .initializeVault(toRaw(cap), fee)
        .accountsPartial({
          admin: payer.publicKey,
          underlyingMint,
          vault,
          shareMint,
          vaultTokenAccount: vaultTokens,
          tokenProgram,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      console.log("\ninitialize_vault:", txUrl(sig));
      break;
    }
    case "open": {
      const sig = await methods
        .openPosition()
        .accountsPartial({ user: payer.publicKey, vault, position, systemProgram: SystemProgram.programId })
        .rpc();
      console.log("\nopen_position:", txUrl(sig));
      break;
    }
    case "config": {
      const [capS = "-", feeS = "-", pausedS = "-"] = rest;
      const cap = capS === "-" ? null : toRaw(capS);
      const fee = feeS === "-" ? null : Number(feeS);
      const paused = pausedS === "-" ? null : pausedS === "true";
      const sig = await methods
        .updateConfig(cap, fee, paused)
        .accountsPartial({ admin: payer.publicKey, vault })
        .rpc();
      console.log("\nupdate_config:", txUrl(sig));
      break;
    }
    case "hack": {
      const attacker = Keypair.generate(); // not the admin; our wallet still pays the fee
      try {
        await methods
          .updateConfig(null, 1000, true)
          .accountsPartial({ admin: attacker.publicKey, vault })
          .signers([attacker])
          .rpc();
        console.log("\n!!! update_config by non-admin SUCCEEDED (this is a bug)");
      } catch (e: any) {
        const code = e?.error?.errorCode?.code ?? e?.message;
        console.log("\nNon-admin update_config rejected as expected:", code);
      }
      break;
    }
    case "close": {
      const sig = await methods
        .closePosition()
        .accountsPartial({ user: payer.publicKey, vault, position })
        .rpc();
      console.log("\nclose_position:", txUrl(sig));
      break;
    }
    case "deposit": {
      const amount = rest[0];
      if (!amount || !/^\d+(\.\d+)?$/.test(amount)) throw new Error("Usage: deposit [MINT] <amount_tokens>");
      const [whole, frac = ""] = amount.split(".");
      const raw = new anchor.BN(whole + frac.padEnd(decimals, "0").slice(0, decimals));
      console.log(`\nBefore: wallet ${await balanceOf(userTokenAccount)} tokens, ${await balanceOf(userShareAccount)} shares`);
      const sig = await methods
        .deposit(raw)
        .accountsPartial({
          user: payer.publicKey,
          vault,
          underlyingMint,
          shareMint,
          vaultTokenAccount: vaultTokens,
          userTokenAccount,
          userShareAccount,
          position,
          tokenProgram,
          associatedTokenProgram: ATA_PROGRAM,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      console.log("deposit:", txUrl(sig));
      console.log(`After:  wallet ${await balanceOf(userTokenAccount)} tokens, ${await balanceOf(userShareAccount)} shares`);
      break;
    }
    case "withdraw": {
      const arg = rest[0];
      if (!arg || !/^(all|\d+(\.\d+)?)$/.test(arg)) throw new Error("Usage: withdraw [MINT] <shares|all>");
      const cfgNow = await accounts.vaultConfig.fetch(vault);
      let raw: anchor.BN;
      if (arg === "all") {
        raw = new anchor.BN((await connection.getTokenAccountBalance(userShareAccount)).value.amount);
      } else {
        const [whole, frac = ""] = arg.split(".");
        raw = new anchor.BN(whole + frac.padEnd(decimals, "0").slice(0, decimals));
      }
      const expected = raw.mul(cfgNow.totalDeposited).div(cfgNow.totalShares);
      const ui = (bn: anchor.BN) => (Number(bn.toString()) / 10 ** decimals).toString();
      console.log(`\nBurning ${ui(raw)} shares -> expecting ${ui(expected)} tokens back`);
      console.log(`Before: wallet ${await balanceOf(userTokenAccount)} tokens, ${await balanceOf(userShareAccount)} shares`);
      const sig = await methods
        .withdraw(raw)
        .accountsPartial({
          user: payer.publicKey,
          vault,
          underlyingMint,
          shareMint,
          vaultTokenAccount: vaultTokens,
          userTokenAccount,
          userShareAccount,
          position,
          tokenProgram,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      console.log("withdraw:", txUrl(sig));
      console.log(`After:  wallet ${await balanceOf(userTokenAccount)} tokens, ${await balanceOf(userShareAccount)} shares`);
      break;
    }
    case "show":
      break;
    default:
      console.error(`Unknown command '${cmd}'. Use: init | show | open | config | hack | close | deposit | withdraw`);
      process.exit(1);
  }

  // ---- State ----
  const cfg = await accounts.vaultConfig.fetchNullable(vault);
  if (!cfg) {
    console.log("\nVault not initialized yet. Run: init");
    return;
  }
  const div = new anchor.BN(10).pow(new anchor.BN(decimals));
  const fmt = (bn: anchor.BN) => `${Number(bn.toString()) / 10 ** decimals} (raw ${bn.toString()})`;
  console.log("\nVaultConfig:");
  console.log("  admin:          ", cfg.admin.toBase58());
  console.log("  underlying_mint:", cfg.underlyingMint.toBase58());
  console.log("  share_mint:     ", cfg.shareMint.toBase58());
  console.log("  deposit_cap:    ", fmt(cfg.depositCap));
  console.log("  fee_bps:        ", cfg.feeBps, `(${cfg.feeBps / 100}%)`);
  console.log("  paused:         ", cfg.paused);
  console.log("  total_deposited:", fmt(cfg.totalDeposited));
  console.log("  total_shares:   ", fmt(cfg.totalShares));

  const share = await connection.getParsedAccountInfo(shareMint);
  const shareInfo = (share.value?.data as any)?.parsed?.info;
  console.log("\nShare token (mint):");
  console.log("  decimals:       ", shareInfo?.decimals);
  console.log("  supply:         ", shareInfo?.supply);
  console.log("  mint authority: ", shareInfo?.mintAuthority, "(= vault PDA)");
  const bal = await connection.getTokenAccountBalance(vaultTokens);
  console.log("Vault token account balance:", bal.value.uiAmountString);

  if (!cfg.totalShares.isZero()) {
    const pps = cfg.totalDeposited.mul(new anchor.BN(1_000_000)).div(cfg.totalShares).toNumber() / 1_000_000;
    console.log("  price per share:", pps, "(grows when deposit fees stay in the vault)");
  }
  console.log("\nMy wallet:");
  console.log("  tokens:", await balanceOf(userTokenAccount), " shares:", await balanceOf(userShareAccount));

  const pos = await accounts.userPosition.fetchNullable(position);
  console.log("\nUserPosition:", pos ? "" : "none (run: open)");
  if (pos) {
    console.log("  owner:    ", pos.owner.toBase58());
    console.log("  deposited:", fmt(pos.deposited));
    console.log("  shares:   ", fmt(pos.shares));
    console.log("  created:  ", new Date(pos.createdAt.toNumber() * 1000).toISOString());
  }

  console.log("\nExplorer:");
  console.log("  vault:      ", addrUrl(vault));
  console.log("  share mint: ", addrUrl(shareMint));
  console.log("  position:   ", addrUrl(position));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
