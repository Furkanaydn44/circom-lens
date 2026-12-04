pragma circom 2.0.0;

template Mul() {
    signal input a;
    signal input b;
    signal output c;

    c <== a * b;
}

// One subcomponent, a public input, and an intermediate signal assigned with
// `<--` (so it is under-constrained). Exercises component paths in .sym and
// signals that --O1 may eliminate.
template Nested() {
    signal input x;
    signal input y;
    signal t;
    signal output out;

    component m = Mul();
    m.a <== x;
    m.b <== y;
    t <-- m.c * 2;
    out <== t + 1;
}

component main {public [x]} = Nested();
