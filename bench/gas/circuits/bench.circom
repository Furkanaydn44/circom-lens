pragma circom 2.1.0;

// A minimal circuit whose only cost driver is its n public signals.
// measure.mjs instantiates it once per n: component main {public [in]} = Bench(n);
template Bench(n) {
    signal input in[n];
    signal input a;

    var sum = 0;
    for (var i = 0; i < n; i++) {
        sum += in[i];
    }
    a * a === sum;
}

// The same circuit plus a chain of `pad` squarings, to measure how much the
// circuit's size (its evaluation domain) moves PLONK/FFLONK verifier gas.
template Padded(n, pad) {
    signal input in[n];
    signal input a;

    component bench = Bench(n);
    bench.in <== in;
    bench.a <== a;

    signal sq[pad];
    sq[0] <== a * a;
    for (var i = 1; i < pad; i++) {
        sq[i] <== sq[i - 1] * sq[i - 1];
    }
}
