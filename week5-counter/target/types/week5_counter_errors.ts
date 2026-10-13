
export const Week5CounterErrorCode = {
  Overflow: 6000,
  Underflow: 6001,
  Unauthorized: 6002
};

export type Week5CounterErrorName = keyof typeof Week5CounterErrorCode;
