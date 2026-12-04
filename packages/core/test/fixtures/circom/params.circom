pragma circom 2.2.0;

template Bits(n) {
    signal input in;
    signal output out[n];
    var acc = 0;
    for (var i = 0; i < n; i++) {
        out[i] <-- (in >> i) & 1;
        out[i] * (out[i] - 1) === 0;
        acc += out[i] * (1 << i);
    }
    acc === in;
}

template Wrap() {
    signal input a;
    component inner = Bits(2);
    inner.in <== a;
}

template Main() {
    signal input a;
    signal input b;
    component b2 = Bits(2);
    component b3 = Bits(3);
    component w = Wrap();
    b2.in <== a;
    b3.in <== b;
    w.a <== a;
}

component main = Main();
