pragma circom 2.2.0;
template Mul() { signal input a; signal input b; signal output c; c <== a * b; }
template Pick(n) {
  signal input x;
  signal output y;
  component m;
  if (n == 1) { m = Mul(); } else { m = Mul(); }
  m.a <== x; m.b <== x;
  y <== Mul()(m.c, x);
}
template Top() {
  signal input x;
  signal output y;
  component p[2];
  p[0] = Pick(1);
  p[1] = Pick(2);
  p[0].x <== x; p[1].x <== x;
  y <== p[0].y + p[1].y;
}
component main = Top();
