pragma circom 2.2.0;

bus Point() {
    signal x;
    signal y;
}

template Mul() {
    signal input a;
    signal input b;
    signal output c;
    c <== a * b;
}

template Sq() {
    signal input in;
    signal output out;
    component m = Mul();
    m.a <== in;
    m.b <== in;
    out <== m.c;
}

template OnlyBus() {
    input Point() p;
    output Point() q;
    q.x <== p.x * p.y;
    q.y <== p.y;
}

template Arrays() {
    signal input xs[2];
    input Point() pt;
    signal output out;
    component sq[2];
    for (var i = 0; i < 2; i++) {
        sq[i] = Sq();
        sq[i].in <== xs[i];
    }
    component ob = OnlyBus();
    ob.p <== pt;
    out <== sq[0].out + sq[1].out + ob.q.x + ob.q.y;
}

component main = Arrays();
