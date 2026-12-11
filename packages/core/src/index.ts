export {
  attributeConstraints,
  buildComponentIndex,
  type ComponentIndex,
  ROOT,
  splitPath,
} from "./attribute/index.js";
export {
  type Analysis,
  analyzeCircuit,
  type BreakdownOptions,
  type BreakdownResult,
  type BreakdownRow,
  type CircuitTotals,
  type CompileReport,
  compileReport,
  constraintBreakdown,
  totalsOf,
} from "./breakdown/index.js";
export { type Diagnostic, parseCircomDiagnostics } from "./circom/diagnostics.js";
export {
  type CompileOptions,
  type CompileOutput,
  compileCircuit,
  type Optimization,
} from "./circom/index.js";
export {
  estimateVerifierGas,
  type GasEstimate,
  type ProofSystem,
  UnsupportedEstimateError,
} from "./cost/index.js";
export {
  type CompareOptions,
  compareCircuits,
  type DiffOptions,
  type DiffResult,
  type DiffRow,
  type DiffSide,
  diffAnalyses,
} from "./diff/index.js";
export {
  CircomLensError,
  CircomNotFoundError,
  CircomVersionError,
  CompileError,
  GitRefError,
  InvariantError,
  R1csFormatError,
  SourceFileError,
  SymFormatError,
} from "./errors.js";
export { type FlamegraphOptions, renderFlamegraph } from "./flame/index.js";
export { type Materialized, materializeAtRef } from "./git/index.js";
export { type LcName, parseR1cs, type R1cs, type R1csHeader } from "./r1cs/index.js";
export { type SourceScan, scanSource } from "./source/index.js";
export { checkSymMatchesR1cs, parseSym, type SymEntry } from "./sym/index.js";
export {
  groupTemplates,
  NO_TEMPLATE,
  resolveTemplateNames,
  type TemplateBreakdownResult,
  type TemplateRow,
  type TemplateSort,
  templateBreakdown,
  templateLabel,
} from "./templates/index.js";
export { buildTree, type ComponentNode } from "./tree/index.js";
