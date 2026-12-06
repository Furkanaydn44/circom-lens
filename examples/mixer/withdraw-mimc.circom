pragma circom 2.1.5;

include "circomlib/circuits/mimcsponge.circom";
include "common.circom";

template HashOne() {
    signal input in;
    signal output out;
    component h = MiMCSponge(1, 220, 1);
    h.ins[0] <== in;
    h.k <== 0;
    out <== h.outs[0];
}

template HashPair() {
    signal input a;
    signal input b;
    signal output out;
    component h = MiMCSponge(2, 220, 1);
    h.ins[0] <== a;
    h.ins[1] <== b;
    h.k <== 0;
    out <== h.outs[0];
}

component main {public [root, nullifierHash, recipient]} = Withdraw(20);
