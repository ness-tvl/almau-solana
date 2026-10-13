use anchor_lang::prelude::*;

declare_id!("T5HVprUq7anMnSP3QuX1jJakU3mmVd4g472YD5DkNKz");

pub const MAX_USERNAME_LEN: usize = 32;
pub const MAX_BIO_LEN: usize = 200;

#[program]
pub mod week6_profile {
    use super::*;

    /// Creates a profile PDA: seeds = ["profile", user_pubkey]
    /// One wallet = exactly one profile.
    pub fn create_profile(ctx: Context<CreateProfile>, username: String, bio: String) -> Result<()> {
        validate(&username, &bio)?;

        let now = Clock::get()?.unix_timestamp;
        let profile = &mut ctx.accounts.profile;
        profile.owner = ctx.accounts.user.key();
        profile.username = username;
        profile.bio = bio;
        profile.created_at = now;
        profile.updated_at = now;
        profile.bump = ctx.bumps.profile;

        msg!("Profile created: {} -> {}", profile.owner, profile.username);
        Ok(())
    }

    pub fn update_profile(ctx: Context<UpdateProfile>, username: String, bio: String) -> Result<()> {
        validate(&username, &bio)?;

        let profile = &mut ctx.accounts.profile;
        profile.username = username;
        profile.bio = bio;
        profile.updated_at = Clock::get()?.unix_timestamp;

        msg!("Profile updated: {}", profile.username);
        Ok(())
    }

    /// Closes the PDA and returns its rent to the owner.
    pub fn delete_profile(_ctx: Context<DeleteProfile>) -> Result<()> {
        msg!("Profile deleted, rent returned to owner");
        Ok(())
    }
}

fn validate(username: &str, bio: &str) -> Result<()> {
    require!(!username.is_empty(), ProfileError::EmptyUsername);
    require!(username.len() <= MAX_USERNAME_LEN, ProfileError::UsernameTooLong);
    require!(bio.len() <= MAX_BIO_LEN, ProfileError::BioTooLong);
    Ok(())
}

#[derive(Accounts)]
pub struct CreateProfile<'info> {
    #[account(
        init,
        payer = user,
        space = 8 + Profile::INIT_SPACE,
        seeds = [b"profile", user.key().as_ref()],
        bump
    )]
    pub profile: Account<'info, Profile>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateProfile<'info> {
    #[account(
        mut,
        seeds = [b"profile", user.key().as_ref()],
        bump = profile.bump,
        constraint = profile.owner == user.key() @ ProfileError::NotOwner
    )]
    pub profile: Account<'info, Profile>,
    pub user: Signer<'info>,
}

#[derive(Accounts)]
pub struct DeleteProfile<'info> {
    #[account(
        mut,
        seeds = [b"profile", user.key().as_ref()],
        bump = profile.bump,
        constraint = profile.owner == user.key() @ ProfileError::NotOwner,
        close = user
    )]
    pub profile: Account<'info, Profile>,
    #[account(mut)]
    pub user: Signer<'info>,
}

#[account]
#[derive(InitSpace)]
pub struct Profile {
    pub owner: Pubkey,
    #[max_len(MAX_USERNAME_LEN)]
    pub username: String,
    #[max_len(MAX_BIO_LEN)]
    pub bio: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub bump: u8,
}

#[error_code]
pub enum ProfileError {
    #[msg("Username cannot be empty")]
    EmptyUsername,
    #[msg("Username is longer than 32 bytes")]
    UsernameTooLong,
    #[msg("Bio is longer than 200 bytes")]
    BioTooLong,
    #[msg("Only the owner can modify this profile")]
    NotOwner,
}
