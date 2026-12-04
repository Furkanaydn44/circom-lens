pragma circom 2.0.0;

// Smallest useful circuit: one non-linear constraint, no subcomponents.
template Multiplier() {
    signal input a;
    signal input b;
    signal output c;

    c <== a * b;
}

component main = Multiplier();
