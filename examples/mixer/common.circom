pragma circom 2.1.5;

// A minimal mixer withdrawal (Tornado-style): prove you know (nullifier, secret)
// whose commitment is a leaf of a Merkle tree with a public root, and reveal
// the nullifier hash. HashLeft/HashPair are defined by the including file.

template MerkleProof(levels) {
    signal input leaf;
    signal input siblings[levels];
    signal input pathIndices[levels];
    signal output root;

    component hashers[levels];
    signal cur[levels + 1];
    signal left[levels];
    signal right[levels];
    cur[0] <== leaf;
    for (var i = 0; i < levels; i++) {
        pathIndices[i] * (1 - pathIndices[i]) === 0;
        left[i] <== cur[i] + pathIndices[i] * (siblings[i] - cur[i]);
        right[i] <== siblings[i] + cur[i] - left[i];
        hashers[i] = HashPair();
        hashers[i].a <== left[i];
        hashers[i].b <== right[i];
        cur[i + 1] <== hashers[i].out;
    }
    root <== cur[levels];
}

template Withdraw(levels) {
    signal input root;
    signal input nullifierHash;
    signal input recipient;
    signal input nullifier;
    signal input secret;
    signal input siblings[levels];
    signal input pathIndices[levels];

    component nh = HashOne();
    nh.in <== nullifier;
    nh.out === nullifierHash;

    component commitment = HashPair();
    commitment.a <== nullifier;
    commitment.b <== secret;

    component tree = MerkleProof(levels);
    tree.leaf <== commitment.out;
    for (var i = 0; i < levels; i++) {
        tree.siblings[i] <== siblings[i];
        tree.pathIndices[i] <== pathIndices[i];
    }
    tree.root === root;

    // Bind the recipient to the proof so it cannot be changed in flight.
    signal recipientSquare <== recipient * recipient;
}
