//! Week 3: Rust for Solana developers
//! Mini Solana Ledger: a CLI that models accounts, lamports, airdrops and
//! transfers with fees. It uses the Rust features Solana programs rely on:
//! struct/enum, impl + traits, Result + `?`, custom errors, match, Option,
//! checked arithmetic (no overflow), HashMap/Vec, borrowing (&, &mut), tests.

use std::collections::HashMap;
use std::fmt;
use std::io::{self, Write};
use std::str::FromStr;

const LAMPORTS_PER_SOL: u64 = 1_000_000_000;
const TX_FEE_LAMPORTS: u64 = 5_000; // same base fee as Solana (per signature)
const MAX_AIRDROP_SOL: f64 = 5.0;

// ---------- Data ----------

#[derive(Debug, Clone)]
struct Account {
    name: String,
    lamports: u64,
    tx_count: u32,
}

impl Account {
    fn new(name: &str) -> Self {
        Self { name: name.to_string(), lamports: 0, tx_count: 0 }
    }
}

impl fmt::Display for Account {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{:<10} {:>15} lamports  ({:.9} SOL), txs: {}",
            self.name,
            self.lamports,
            to_sol(self.lamports),
            self.tx_count
        )
    }
}

#[derive(Debug, Clone)]
enum TxKind {
    Airdrop { to: String, lamports: u64 },
    Transfer { from: String, to: String, lamports: u64, fee: u64 },
}

impl fmt::Display for TxKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TxKind::Airdrop { to, lamports } => {
                write!(f, "AIRDROP   {} <- {:.9} SOL", to, to_sol(*lamports))
            }
            TxKind::Transfer { from, to, lamports, fee } => write!(
                f,
                "TRANSFER  {} -> {}  {:.9} SOL (fee {} lamports)",
                from,
                to,
                to_sol(*lamports),
                fee
            ),
        }
    }
}

// ---------- Errors (like #[error_code] in Anchor) ----------

#[derive(Debug, PartialEq)]
enum LedgerError {
    AccountExists(String),
    AccountNotFound(String),
    InsufficientFunds { needed: u64, available: u64 },
    InvalidAmount(String),
    AirdropLimit,
    SameAccount,
    Overflow,
    UnknownCommand(String),
    MissingArgs(&'static str),
}

impl fmt::Display for LedgerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LedgerError::AccountExists(n) => write!(f, "account '{}' already exists", n),
            LedgerError::AccountNotFound(n) => write!(f, "account '{}' not found", n),
            LedgerError::InsufficientFunds { needed, available } => write!(
                f,
                "insufficient funds: need {} lamports, have {}",
                needed, available
            ),
            LedgerError::InvalidAmount(s) => write!(f, "invalid amount '{}'", s),
            LedgerError::AirdropLimit => write!(f, "airdrop limit is {} SOL", MAX_AIRDROP_SOL),
            LedgerError::SameAccount => write!(f, "cannot transfer to the same account"),
            LedgerError::Overflow => write!(f, "arithmetic overflow"),
            LedgerError::UnknownCommand(c) => write!(f, "unknown command '{}', type 'help'", c),
            LedgerError::MissingArgs(usage) => write!(f, "usage: {}", usage),
        }
    }
}

impl std::error::Error for LedgerError {}

type Result<T> = std::result::Result<T, LedgerError>;

// ---------- Helpers ----------

fn to_sol(lamports: u64) -> f64 {
    lamports as f64 / LAMPORTS_PER_SOL as f64
}

fn parse_sol(s: &str) -> Result<u64> {
    let sol: f64 = s.parse().map_err(|_| LedgerError::InvalidAmount(s.to_string()))?;
    if !sol.is_finite() || sol <= 0.0 {
        return Err(LedgerError::InvalidAmount(s.to_string()));
    }
    let lamports = (sol * LAMPORTS_PER_SOL as f64).round();
    if lamports > u64::MAX as f64 {
        return Err(LedgerError::Overflow);
    }
    Ok(lamports as u64)
}

// ---------- Ledger (like on-chain state) ----------

#[derive(Default)]
struct Ledger {
    accounts: HashMap<String, Account>,
    history: Vec<TxKind>,
}

impl Ledger {
    fn create(&mut self, name: &str) -> Result<()> {
        if self.accounts.contains_key(name) {
            return Err(LedgerError::AccountExists(name.to_string()));
        }
        self.accounts.insert(name.to_string(), Account::new(name));
        Ok(())
    }

    fn get(&self, name: &str) -> Result<&Account> {
        self.accounts
            .get(name)
            .ok_or_else(|| LedgerError::AccountNotFound(name.to_string()))
    }

    fn get_mut(&mut self, name: &str) -> Result<&mut Account> {
        self.accounts
            .get_mut(name)
            .ok_or_else(|| LedgerError::AccountNotFound(name.to_string()))
    }

    fn airdrop(&mut self, to: &str, lamports: u64) -> Result<()> {
        if lamports > (MAX_AIRDROP_SOL * LAMPORTS_PER_SOL as f64) as u64 {
            return Err(LedgerError::AirdropLimit);
        }
        let acc = self.get_mut(to)?;
        acc.lamports = acc.lamports.checked_add(lamports).ok_or(LedgerError::Overflow)?;
        acc.tx_count += 1;
        self.history.push(TxKind::Airdrop { to: to.to_string(), lamports });
        Ok(())
    }

    fn transfer(&mut self, from: &str, to: &str, lamports: u64) -> Result<()> {
        if from == to {
            return Err(LedgerError::SameAccount);
        }
        self.get(to)?; // validate destination before touching balances
        let needed = lamports.checked_add(TX_FEE_LAMPORTS).ok_or(LedgerError::Overflow)?;

        let sender = self.get_mut(from)?;
        if sender.lamports < needed {
            return Err(LedgerError::InsufficientFunds { needed, available: sender.lamports });
        }
        sender.lamports -= needed; // safe: checked above
        sender.tx_count += 1;

        let receiver = self.get_mut(to)?;
        receiver.lamports = receiver.lamports.checked_add(lamports).ok_or(LedgerError::Overflow)?;

        self.history.push(TxKind::Transfer {
            from: from.to_string(),
            to: to.to_string(),
            lamports,
            fee: TX_FEE_LAMPORTS,
        });
        Ok(())
    }

    fn total_supply(&self) -> u64 {
        self.accounts.values().map(|a| a.lamports).sum()
    }
}

// ---------- Commands (like instructions) ----------

#[derive(Debug, PartialEq)]
enum Command {
    New(String),
    Airdrop(String, u64),
    Transfer(String, String, u64),
    Balance(String),
    Accounts,
    History,
    Convert(u64),
    Help,
    Exit,
}

impl FromStr for Command {
    type Err = LedgerError;

    fn from_str(line: &str) -> Result<Self> {
        let parts: Vec<&str> = line.split_whitespace().collect();
        match parts.as_slice() {
            ["new", name] => Ok(Command::New(name.to_string())),
            ["new", ..] => Err(LedgerError::MissingArgs("new <name>")),
            ["airdrop", to, sol] => Ok(Command::Airdrop(to.to_string(), parse_sol(sol)?)),
            ["airdrop", ..] => Err(LedgerError::MissingArgs("airdrop <name> <sol>")),
            ["transfer", from, to, sol] => {
                Ok(Command::Transfer(from.to_string(), to.to_string(), parse_sol(sol)?))
            }
            ["transfer", ..] => Err(LedgerError::MissingArgs("transfer <from> <to> <sol>")),
            ["balance", name] => Ok(Command::Balance(name.to_string())),
            ["balance", ..] => Err(LedgerError::MissingArgs("balance <name>")),
            ["accounts"] => Ok(Command::Accounts),
            ["history"] => Ok(Command::History),
            ["convert", sol] => Ok(Command::Convert(parse_sol(sol)?)),
            ["convert", ..] => Err(LedgerError::MissingArgs("convert <sol>")),
            ["help"] | [] => Ok(Command::Help),
            ["exit"] | ["quit"] => Ok(Command::Exit),
            [other, ..] => Err(LedgerError::UnknownCommand(other.to_string())),
        }
    }
}

fn execute(ledger: &mut Ledger, cmd: Command) -> Result<bool> {
    match cmd {
        Command::New(name) => {
            ledger.create(&name)?;
            println!("✔ account '{}' created", name);
        }
        Command::Airdrop(to, lamports) => {
            ledger.airdrop(&to, lamports)?;
            println!("✔ airdropped {:.9} SOL to {}", to_sol(lamports), to);
        }
        Command::Transfer(from, to, lamports) => {
            ledger.transfer(&from, &to, lamports)?;
            println!(
                "✔ sent {:.9} SOL {} -> {} (fee {} lamports)",
                to_sol(lamports),
                from,
                to,
                TX_FEE_LAMPORTS
            );
        }
        Command::Balance(name) => println!("{}", ledger.get(&name)?),
        Command::Accounts => {
            if ledger.accounts.is_empty() {
                println!("(no accounts)");
            }
            let mut list: Vec<&Account> = ledger.accounts.values().collect();
            list.sort_by(|a, b| b.lamports.cmp(&a.lamports));
            for acc in list {
                println!("  {}", acc);
            }
            println!("  total: {:.9} SOL", to_sol(ledger.total_supply()));
        }
        Command::History => {
            if ledger.history.is_empty() {
                println!("(no transactions)");
            }
            for (i, tx) in ledger.history.iter().enumerate() {
                println!("  #{:<3} {}", i + 1, tx);
            }
        }
        Command::Convert(lamports) => {
            println!("{:.9} SOL = {} lamports", to_sol(lamports), lamports)
        }
        Command::Help => print_help(),
        Command::Exit => return Ok(false),
    }
    Ok(true)
}

fn print_help() {
    println!("Commands:");
    println!("  new <name>                   create account");
    println!("  airdrop <name> <sol>         get test SOL (max {} SOL)", MAX_AIRDROP_SOL);
    println!("  transfer <from> <to> <sol>   send SOL (fee {} lamports)", TX_FEE_LAMPORTS);
    println!("  balance <name>               show balance");
    println!("  accounts                     list all accounts");
    println!("  history                      list all transactions");
    println!("  convert <sol>                SOL -> lamports");
    println!("  help | exit");
}

fn main() {
    println!("=== Mini Solana Ledger (AlmaU Week 3) ===");
    print_help();

    let mut ledger = Ledger::default();
    let stdin = io::stdin();

    loop {
        print!("\n> ");
        io::stdout().flush().ok();

        let mut line = String::new();
        match stdin.read_line(&mut line) {
            Ok(0) => break, // EOF (Ctrl+D)
            Ok(_) => {}
            Err(e) => {
                eprintln!("read error: {}", e);
                break;
            }
        }

        match line.trim().parse::<Command>().and_then(|cmd| execute(&mut ledger, cmd)) {
            Ok(true) => {}
            Ok(false) => break,
            Err(e) => println!("✘ error: {}", e),
        }
    }
    println!("bye!");
}

// ---------- Tests ----------

#[cfg(test)]
mod tests {
    use super::*;

    fn ledger_with(names: &[&str]) -> Ledger {
        let mut l = Ledger::default();
        for n in names {
            l.create(n).unwrap();
        }
        l
    }

    #[test]
    fn parse_sol_to_lamports() {
        assert_eq!(parse_sol("1").unwrap(), LAMPORTS_PER_SOL);
        assert_eq!(parse_sol("0.5").unwrap(), 500_000_000);
        assert!(parse_sol("-1").is_err());
        assert!(parse_sol("abc").is_err());
    }

    #[test]
    fn transfer_moves_funds_and_charges_fee() {
        let mut l = ledger_with(&["alice", "bob"]);
        l.airdrop("alice", 2 * LAMPORTS_PER_SOL).unwrap();
        l.transfer("alice", "bob", LAMPORTS_PER_SOL).unwrap();
        assert_eq!(l.get("bob").unwrap().lamports, LAMPORTS_PER_SOL);
        assert_eq!(l.get("alice").unwrap().lamports, LAMPORTS_PER_SOL - TX_FEE_LAMPORTS);
        assert_eq!(l.history.len(), 2);
    }

    #[test]
    fn insufficient_funds_is_rejected() {
        let mut l = ledger_with(&["alice", "bob"]);
        let err = l.transfer("alice", "bob", 1).unwrap_err();
        assert!(matches!(err, LedgerError::InsufficientFunds { .. }));
    }

    #[test]
    fn duplicate_and_missing_accounts() {
        let mut l = ledger_with(&["alice"]);
        assert_eq!(l.create("alice"), Err(LedgerError::AccountExists("alice".into())));
        assert!(matches!(l.get("nobody"), Err(LedgerError::AccountNotFound(_))));
    }

    #[test]
    fn airdrop_limit_and_same_account() {
        let mut l = ledger_with(&["alice"]);
        assert_eq!(l.airdrop("alice", 6 * LAMPORTS_PER_SOL), Err(LedgerError::AirdropLimit));
        assert_eq!(l.transfer("alice", "alice", 1), Err(LedgerError::SameAccount));
    }

    #[test]
    fn command_parsing() {
        assert_eq!("new bob".parse::<Command>(), Ok(Command::New("bob".into())));
        assert_eq!(
            "transfer a b 0.1".parse::<Command>(),
            Ok(Command::Transfer("a".into(), "b".into(), 100_000_000))
        );
        assert!(matches!("fly".parse::<Command>(), Err(LedgerError::UnknownCommand(_))));
    }
}
