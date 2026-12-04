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

// main has only bus signals plus a real subcomponent.
template BusMain() {
    input Point() p;
    output Point() q;
    component s = Sq();
    s.in <== p.x;
    q.x <== s.out;
    q.y <== p.y;
}

component main = BusMain();
