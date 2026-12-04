pragma circom 2.0.0;

template Pass() {
    signal input in;
    signal output out;
    out <== in;
}

// Only linear wiring: --O1 removes every constraint.
template Zero() {
    signal input a;
    signal output b;
    component p = Pass();
    p.in <== a;
    b <== p.out;
}

component main = Zero();
