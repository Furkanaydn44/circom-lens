/** Base class for every error core raises; adapters map it to isError / exit codes. */
export class CircomLensError extends Error {
  override name = "CircomLensError";
}

/** The input is not a well-formed iden3 binary .r1cs file. */
export class R1csFormatError extends CircomLensError {
  override name = "R1csFormatError";
}
