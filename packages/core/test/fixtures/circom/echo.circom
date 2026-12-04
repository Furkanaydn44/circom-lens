pragma circom 2.0.0;

// At --O1 the linear `d <== a` is substituted away and private input `a`
// loses its wire, so 1 + outputs + inputs > wires. Valid circuit.
template Echo() {
    signal input a;
    signal input b;
    signal output c;
    signal output d;
    c <== a * b;
    d <== a;
}

component main = Echo();
