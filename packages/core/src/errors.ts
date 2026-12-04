import type { Diagnostic } from "./circom/diagnostics.js";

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

/** The circom binary could not be found or run. */
export class CircomNotFoundError extends CircomLensError {
  override name = "CircomNotFoundError";
}

/** The installed circom is too old or reports a version we cannot read. */
export class CircomVersionError extends CircomLensError {
  override name = "CircomVersionError";
}

/** The circuit source file does not exist or is not a file. */
export class SourceFileError extends CircomLensError {
  override name = "SourceFileError";
}

/** circom rejected the circuit; `diagnostics` holds its parsed errors. */
export class CompileError extends CircomLensError {
  override name = "CompileError";
  constructor(
    message: string,
    readonly diagnostics: Diagnostic[],
  ) {
    super(message);
  }
}

/** An internal consistency check failed: a bug in circom-lens, not in the user's input. */
export class InvariantError extends CircomLensError {
  override name = "InvariantError";
}

/** A git ref could not be resolved or materialized (bad ref, file absent at the ref, not a repository). */
export class GitRefError extends CircomLensError {
  override name = "GitRefError";
}
