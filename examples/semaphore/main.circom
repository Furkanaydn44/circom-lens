pragma circom 2.1.5;

// Semaphore v4 (MIT), installed from npm; see examples/README.md.
include "semaphore.circom";

component main {public [message, scope]} = Semaphore(20);
