pragma circom 2.0.0;

template Broken() {
    signal input a;
    signal output b;
    b <== a *;
}

component main = Broken();
