# Security policy

## Reporting a vulnerability in ScopeLace

Please report vulnerabilities privately. Do not open a public issue.

Once the repository is public, use GitHub's **Security → Report a
vulnerability** form on this repository, or write to
**security@scopelace.com**. Include the affected version or
commit, steps to reproduce, and the impact you observed. You will get an
acknowledgement within 7 days.

## How ScopeLace protects your data

See [docs/threat-model.md](docs/threat-model.md): what is stored, who it is
protected from, how, and the known limits.

## Scope of this policy

This policy covers the ScopeLace code in this repository. The demo
applications under `labs/` are **deliberately vulnerable**; their
planted bugs are documented and are not security issues. Report a lab bug
only if it lets an attacker escape the lab, for example reaching the host or
the internet from inside it.

## Using ScopeLace responsibly

ScopeLace is for systems you own or are explicitly authorized to test. The
project does not accept reports, contributions or lab content based on
testing third-party systems without permission.
