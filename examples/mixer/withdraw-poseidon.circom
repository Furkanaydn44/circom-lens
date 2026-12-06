pragma circom 2.1.5;

include "circomlib/circuits/poseidon.circom";
include "common.circom";

template HashOne() {
    signal input in;
    signal output out;
    out <== Poseidon(1)([in]);
}

template HashPair() {
    signal input a;
    signal input b;
    signal output out;
    out <== Poseidon(2)([a, b]);
}

component main {public [root, nullifierHash, recipient]} = Withdraw(20);
