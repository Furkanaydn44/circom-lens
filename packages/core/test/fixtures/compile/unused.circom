pragma circom 2.0.0;

// Compiles, but circom warns that `unused` is never constrained.
template Unused() {
    signal input a;
    signal input unused;
    signal output b;
    b <== a * a;
}

component main = Unused();
