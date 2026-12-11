# Security policy

## Supported versions

The latest 0.x release of `circom-lens`, `circom-lens-mcp` and the GitHub Action (`@v0`).

## Reporting a vulnerability

Please report privately through GitHub: the repository's **Security** tab → **Report a vulnerability**. Don't open a public issue. You'll get a first response within 7 days.

In scope, for example:

- the MCP server reading or compiling files outside its root (`CIRCOM_LENS_ROOT`), through paths, symlinks or `include`s;
- command or argument injection through CLI arguments, MCP tool inputs or action inputs;
- the GitHub Action exposing or misusing its token.

circom-lens analyzes constraint costs; it does not check circuits for soundness, so a bug in *your* circuit is not a circom-lens vulnerability.
