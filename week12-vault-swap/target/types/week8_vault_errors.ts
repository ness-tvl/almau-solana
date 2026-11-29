
export const Week8VaultErrorCode = {
  Unauthorized: 6000,
  FeeTooHigh: 6001,
  CapBelowDeposits: 6002,
  VaultPaused: 6003,
  PositionNotEmpty: 6004,
  ZeroAmount: 6005,
  CapExceeded: 6006,
  ZeroShares: 6007,
  MathOverflow: 6008,
  InsufficientLiquidity: 6009,
  InvalidPool: 6010,
  PoolWithoutUnderlying: 6011,
  InvalidStrategyAccount: 6012,
  SlippageExceeded: 6013,
  PositionAlreadyOpen: 6014,
  NoOpenPosition: 6015,
  InvalidPosition: 6016,
  InvalidRange: 6017,
  InsufficientShares: 6018
};

export type Week8VaultErrorName = keyof typeof Week8VaultErrorCode;
