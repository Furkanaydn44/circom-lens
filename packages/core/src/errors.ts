/** Base class for every error core raises; adapters map it to isError / exit codes. */
export class CircomLensError extends Error {
  override name = "CircomLensError";
}

/** The input is not a well-formed iden3 binary .r1cs file. */
export class R1csFormatError extends CircomLensError {
  override name = "R1csFormatError";
}

/** A .sym file is malformed or does not describe the wires of its .r1cs. */
export class SymFormatError extends CircomLensError {
  override name = "SymFormatError";
}

/** An internal consistency check failed: a bug in circom-lens, not in the user's input. */
export class InvariantError extends CircomLensError {
  override name = "InvariantError";
}
