//! Week 8: Liquidity Vault — skeleton
//! - VaultConfig PDA   seeds = ["vault", underlying_mint]      (settings account)
//! - Share mint PDA    seeds = ["share", vault]                 (share token, mint authority = vault PDA)
//! - Vault token acct  seeds = ["vault_tokens", vault]          (holds deposited tokens, authority = vault PDA)
//! - UserPosition PDA  seeds = ["user", vault, user]            (one per user per vault)
//!
//! Deposit / withdraw / pool integration come in weeks 9–13.
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

declare_id!("CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne");

pub const VAULT_SEED: &[u8] = b"vault";
pub const SHARE_SEED: &[u8] = b"share";
pub const VAULT_TOKENS_SEED: &[u8] = b"vault_tokens";
pub const USER_SEED: &[u8] = b"user";
pub const MAX_FEE_BPS: u16 = 1_000; // 10%

#[program]
pub mod week8_vault {
    use super::*;

    /// Creates the vault settings account, the share-token mint and the vault token account.
    pub fn initialize_vault(ctx: Context<InitializeVault>, deposit_cap: u64, fee_bps: u16) -> Result<()> {
        require!(fee_bps <= MAX_FEE_BPS, VaultError::FeeTooHigh);

        let vault = &mut ctx.accounts.vault;
        vault.admin = ctx.accounts.admin.key();
        vault.underlying_mint = ctx.accounts.underlying_mint.key();
        vault.share_mint = ctx.accounts.share_mint.key();
        vault.vault_token_account = ctx.accounts.vault_token_account.key();
        vault.token_program = ctx.accounts.token_program.key();
        vault.deposit_cap = deposit_cap;
        vault.fee_bps = fee_bps;
        vault.total_deposited = 0;
        vault.total_shares = 0;
        vault.paused = false;
        vault.bump = ctx.bumps.vault;
        vault.share_mint_bump = ctx.bumps.share_mint;
        vault.vault_tokens_bump = ctx.bumps.vault_token_account;

        msg!(
            "Vault initialized: underlying={} share_mint={} cap={} fee_bps={}",
            vault.underlying_mint,
            vault.share_mint,
            deposit_cap,
            fee_bps
        );
        Ok(())
    }

    /// Admin-only: change deposit cap, fee and pause flag.
    pub fn update_config(
        ctx: Context<UpdateConfig>,
        deposit_cap: Option<u64>,
        fee_bps: Option<u16>,
        paused: Option<bool>,
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        if let Some(cap) = deposit_cap {
            require!(cap >= vault.total_deposited, VaultError::CapBelowDeposits);
            vault.deposit_cap = cap;
        }
        if let Some(fee) = fee_bps {
            require!(fee <= MAX_FEE_BPS, VaultError::FeeTooHigh);
            vault.fee_bps = fee;
        }
        if let Some(p) = paused {
            vault.paused = p;
        }
        msg!(
            "Config updated: cap={} fee_bps={} paused={}",
            vault.deposit_cap,
            vault.fee_bps,
            vault.paused
        );
        Ok(())
    }

    /// Creates the user's position PDA in this vault (one per wallet).
    pub fn open_position(ctx: Context<OpenPosition>) -> Result<()> {
        let position = &mut ctx.accounts.position;
        position.owner = ctx.accounts.user.key();
        position.vault = ctx.accounts.vault.key();
        position.deposited = 0;
        position.shares = 0;
        position.created_at = Clock::get()?.unix_timestamp;
        position.bump = ctx.bumps.position;
        msg!("Position opened: user={} vault={}", position.owner, position.vault);
        Ok(())
    }

    /// Closes an empty position and returns the rent to the user.
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        require!(ctx.accounts.position.shares == 0, VaultError::PositionNotEmpty);
        msg!("Position closed");
        Ok(())
    }
}

// ---------------- Accounts ----------------

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(mint::token_program = token_program)]
    pub underlying_mint: InterfaceAccount<'info, Mint>,

    #[account(
        init,
        payer = admin,
        space = 8 + VaultConfig::INIT_SPACE,
        seeds = [VAULT_SEED, underlying_mint.key().as_ref()],
        bump
    )]
    pub vault: Account<'info, VaultConfig>,

    /// Share token: same decimals as the underlying, only the vault PDA can mint.
    #[account(
        init,
        payer = admin,
        seeds = [SHARE_SEED, vault.key().as_ref()],
        bump,
        mint::decimals = underlying_mint.decimals,
        mint::authority = vault,
        mint::freeze_authority = vault,
        mint::token_program = token_program
    )]
    pub share_mint: InterfaceAccount<'info, Mint>,

    /// Where deposited underlying tokens will live; owned by the vault PDA.
    #[account(
        init,
        payer = admin,
        seeds = [VAULT_TOKENS_SEED, vault.key().as_ref()],
        bump,
        token::mint = underlying_mint,
        token::authority = vault,
        token::token_program = token_program
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        has_one = admin @ VaultError::Unauthorized
    )]
    pub vault: Account<'info, VaultConfig>,
}

#[derive(Accounts)]
pub struct OpenPosition<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        constraint = !vault.paused @ VaultError::VaultPaused
    )]
    pub vault: Account<'info, VaultConfig>,

    #[account(
        init,
        payer = user,
        space = 8 + UserPosition::INIT_SPACE,
        seeds = [USER_SEED, vault.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Account<'info, UserPosition>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump
    )]
    pub vault: Account<'info, VaultConfig>,

    #[account(
        mut,
        seeds = [USER_SEED, vault.key().as_ref(), user.key().as_ref()],
        bump = position.bump,
        has_one = vault,
        constraint = position.owner == user.key() @ VaultError::Unauthorized,
        close = user
    )]
    pub position: Account<'info, UserPosition>,
}

// ---------------- State ----------------

#[account]
#[derive(InitSpace)]
pub struct VaultConfig {
    pub admin: Pubkey,
    pub underlying_mint: Pubkey,
    pub share_mint: Pubkey,
    pub vault_token_account: Pubkey,
    pub token_program: Pubkey,
    pub deposit_cap: u64,
    pub total_deposited: u64,
    pub total_shares: u64,
    pub fee_bps: u16,
    pub paused: bool,
    pub bump: u8,
    pub share_mint_bump: u8,
    pub vault_tokens_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct UserPosition {
    pub owner: Pubkey,
    pub vault: Pubkey,
    pub deposited: u64,
    pub shares: u64,
    pub created_at: i64,
    pub bump: u8,
}

// ---------------- Errors ----------------

#[error_code]
pub enum VaultError {
    #[msg("Only the vault admin can do this")]
    Unauthorized,
    #[msg("Fee is above the 10% maximum")]
    FeeTooHigh,
    #[msg("Deposit cap cannot be below current deposits")]
    CapBelowDeposits,
    #[msg("Vault is paused")]
    VaultPaused,
    #[msg("Position still holds shares")]
    PositionNotEmpty,
}
