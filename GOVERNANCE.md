# Governance

ScopeLace is a small project with two maintainers. This page says who decides
what, so contributors know what to expect.

## Maintainers

[dionissh](https://github.com/dionissh) and
[MalisaSadiku](https://github.com/MalisaSadiku). They are the owners of the
`scopelace` GitHub organisation, hold the copyright jointly and are the
`@scopelace/maintainers` team in [CODEOWNERS](.github/CODEOWNERS).

## How decisions are made

- Day to day (bug fixes, documentation, small changes): either maintainer can
  review and merge, after the checks pass.
- Larger changes (new features, changes to the scope check, redaction,
  authentication, file permissions, storage or anything that can send data off
  the computer): both maintainers agree, written down in the issue or pull
  request.
- Licence, trademark, releases, security fixes and any change of ownership:
  both maintainers agree.
- If the two disagree, the change waits. Nothing is merged on one vote when
  both are needed.

## Contributions

- Anyone may open an issue, a discussion or a pull request. Read
  [CONTRIBUTING.md](CONTRIBUTING.md) first.
- Pull requests need passing checks (`pnpm check`) and one maintainer review.
  The maintainers do not merge their own larger changes without the other's
  review.
- Contributors agree to [CLA.md](CLA.md) once. The CLA lets the maintainers
  keep the option of offering ScopeLace under other terms in addition to the
  AGPL; it does not take your authorship away.

## Security reports

Send them privately as described in [SECURITY.md](SECURITY.md), never in a
public issue. You get an acknowledgement within 7 days. Other reports and questions are
answered as time allows, because this is a part-time project.

## Releases

Releases are built by the release workflow from a tag, with checksums, an SBOM
and a build attestation. Both maintainers approve a release. The change list
is in [CHANGELOG.md](CHANGELOG.md).

## Conduct

[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) applies in every project space.
Report problems to contact@scopelace.com.

## Changing this page

Either maintainer may propose a change; both must agree. If the project gains
more maintainers, this page will say how they are chosen.
