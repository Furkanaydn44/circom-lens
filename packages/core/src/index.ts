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
export { parseR1cs, type LcName, type R1cs, type R1csHeader } from "./r1cs/index.js";
export { checkSymMatchesR1cs, parseSym, type SymEntry } from "./sym/index.js";
export {
  ROOT,
  attributeConstraints,
  buildComponentIndex,
  splitPath,
  type ComponentIndex,
} from "./attribute/index.js";
export { buildTree, type ComponentNode } from "./tree/index.js";
export {
  compileCircuit,
  type CompileOptions,
  type CompileOutput,
  type Optimization,
} from "./circom/index.js";
export { scanSource, type SourceScan } from "./source/index.js";
export { parseCircomDiagnostics, type Diagnostic } from "./circom/diagnostics.js";
export {
  analyzeCircuit,
  compileReport,
  constraintBreakdown,
  totalsOf,
  type CompileReport,
  type Analysis,
  type BreakdownOptions,
  type BreakdownResult,
  type BreakdownRow,
  type CircuitTotals,
} from "./breakdown/index.js";
export {
  NO_TEMPLATE,
  templateLabel,
  groupTemplates,
  resolveTemplateNames,
  templateBreakdown,
  type TemplateBreakdownResult,
  type TemplateSort,
  type TemplateRow,
} from "./templates/index.js";
export {
  UnsupportedEstimateError,
  estimateVerifierGas,
  type GasEstimate,
  type ProofSystem,
} from "./cost/index.js";
export { materializeAtRef, type Materialized } from "./git/index.js";
export {
  compareCircuits,
  diffAnalyses,
  type CompareOptions,
  type DiffOptions,
  type DiffResult,
  type DiffRow,
  type DiffSide,
} from "./diff/index.js";
export { renderFlamegraph, type FlamegraphOptions } from "./flame/index.js";
