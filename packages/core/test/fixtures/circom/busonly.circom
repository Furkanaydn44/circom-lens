pragma circom 2.2.0;

bus Point() {
    signal x;
    signal y;
}

template Sq() {
    signal input in;
    signal output out;
    out <== in * in;
}

// A bus-only template that contains a real subcomponent.
template Add() {
    input Point() p;
    output Point() q;
    component s = Sq();
    s.in <== p.x;
    q.x <== s.out + p.y;
    q.y <== p.y;
}

template Top() {
    signal input x;
    signal input y;
    signal output out;
    component ad = Add();
    ad.p.x <== x;
    ad.p.y <== y;
    out <== ad.q.x + ad.q.y;
}

component main = Top();
