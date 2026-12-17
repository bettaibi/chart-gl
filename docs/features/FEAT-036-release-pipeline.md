---
id: FEAT-036
title: Release pipeline and npm publishing
status: draft
implementation:
  frontend: required
  backend: not-required
---

# FEAT-036 — Release pipeline and npm publishing

## 1. Summary

This feature delivers the path from a merged pull request to a published, provenance-attested npm
release and an updated production docs site, with a manual release checklist that guards the
performance and compatibility targets.

- Changesets collect release notes per PR.
- A "Version packages" PR accumulates them.
- Merging that PR publishes `chart-gl` through npm trusted publishing and deploys the docs for that release.

It is a draft because licensing clearance blocks the first public publish (Architecture §20).

## 2. User story

> As a **maintainer**, I want releases to be versioned, changelogged, published with provenance and
> matched by the docs automatically, so that shipping a version is one merge and needs no stored npm
> token.

## 3. Context

- **Governing sections:**
  - Architecture §16 (environments, flow, package output, rollback);
  - AD-010 (ESM-only, Changesets, trusted publishing);
  - §9 Versioning (semver; 0.x minors may break the plugin API);
  - §11 Supply chain and Licensing;
  - §14 Manual release check;
  - §18 (MIT, upstream notice);
  - §20 (licensing, npm name).
- **What already exists or comes first:**
  - FEAT-001 delivers the workspace, the package build (ESM, `.d.ts`, source maps, root-only `exports`, `sideEffects: false`, peer and D3 dependencies, `'use client'` preserved), PR CI quality gates, and the Vercel configuration whose GitHub integration deploys docs previews. FEAT-001's `vercel.json` turns off Vercel's Git deployments of `main`, so nothing deploys production docs until this feature does.
  - This feature adds only what happens on and after merge to `main`.
- **Repository today:**
  - The root `LICENSE` is MIT.
  - **No upstream TimeChart (huww98/TimeChart) copyright notice exists anywhere in the repository.** `time-chart/` contains no LICENSE or NOTICE file. The notice must be added, copied verbatim from the upstream repository's LICENSE.
- **Out of this feature:** what ships in 0.1. Which features are in the first release is the user's decision, not a dependency of the pipeline (Architecture §18: incremental 0.x, core and line chart first).

## 4. Business requirements

1. **License.** The package is published under the MIT license (Architecture §18).
2. **Upstream notice.** The upstream TimeChart MIT copyright and permission notice is retained in the repository and in the published package, as its license requires (Architecture §11 Licensing). The text is copied verbatim from upstream; it is not paraphrased or reconstructed.
3. **Provenance clearance — blocks the first publish.**
   - Some time-chart-derived code isn't in upstream TimeChart. The nucleotide logo, range handle and group labels came from a `@shared/chart` package in another monorepo.
   - That code may not be published under this repository's MIT license and copyright holder until its original owner has cleared it.
   - This blocks the **first public npm publish and the public production docs deploy** (Architecture §20). It is a legal/ownership decision, not a technical one.
4. **Package name.** It must be confirmed: `chart-gl`, or a scope `@<scope>/chart-gl` (Architecture §20). If a scope is used, the package is still published publicly.
5. **No stored npm credentials.** No long-lived npm token is stored. Publishing uses npm trusted publishing (OIDC from GitHub Actions) with provenance, and the npm account uses 2FA (Architecture §11 Supply chain).

## 5. Functional requirements

1. **Changesets.** The repository uses Changesets.
   - A PR that changes the `chart-gl` package can include a changeset describing the change and its semver bump.
   - The docs site is not a published package and carries no version.
2. **Version PR.** On every merge to `main` that contains changesets, a "Version packages" PR is created or updated. It contains the version bump and the changelog entries accumulated since the last release.
3. **0.x changelog.** While the major version is 0, the changelog states plainly when a minor release breaks the plugin API (Architecture §9 Versioning).
4. **Publish.** Merging the "Version packages" PR publishes `chart-gl` to npm from GitHub Actions:
   - using npm trusted publishing (OIDC), with a provenance attestation linking the package version to the workflow run and commit;
   - with no npm token stored in repository or organisation secrets.
5. **Docs follow releases.** The same release deploys the production docs site to Vercel from the released commit, so the production docs always describe a released version (Architecture §16). How the release triggers that deploy is an open question (§20). PR previews remain FEAT-001's.
6. **Package contents.** The published tarball contains:
   - ESM JavaScript, `.d.ts` files and source maps;
   - `package.json` with root-only `exports`, `sideEffects: false`, React/react-dom as peers `^18 || ^19`, and D3 submodules as dependencies;
   - the `'use client'` directive preserved at the top of the `ChartGL` module;
   - the MIT LICENSE including the upstream TimeChart notice.
   It contains nothing else: no tests, no docs site, no `time-chart/` sources. Architecture §16, AD-010.
7. **Metadata.** Package metadata names the license, the repository and the docs site as homepage.
8. **Release checklist.** A checked-in, manual checklist is completed before each "Version packages" PR is merged (Architecture §14 Manual). Where it lives is the implementer's choice. It covers:
   - **Throughput:** the §4 targets via the performance page (FEAT-016), on the reference hardware class (Intel Iris Xe / Apple M1, current Chrome), for every chart type that has a scenario on that page;
   - **Browser matrix:** current and previous major of Chrome, Edge and Firefox, and Safari ≥ 15, with the docs examples rendering and interacting (Architecture §4);
   - **Tree-shaking:** a fixture consumer importing only `ChartGL` and `lineChart` is bundled, and the bundle contains no other renderer's shader source or other plugin code (Architecture §4 Bundle, §12);
   - **CSP:** the docs preview for the release commit runs every example under the team CSP with no violations (Architecture §11);
   - **Licensing:** the upstream notice is present in the tarball.
9. **Rollback.** A rollback procedure is documented:
   - npm: deprecate the bad version and publish a fix as a patch. Unpublishing isn't the plan (Architecture §16).
   - Docs: roll back to a previous production deployment with Vercel's Instant Rollback.
10. **Credentials.** The pipeline requests only the GitHub Actions permissions it needs. That includes the OIDC token permission for publishing. Any Vercel credential the production deploy needs is stored only as a GitHub Actions secret.

## 6. Acceptance criteria

**Happy path**
- **Given** a merged PR that includes a changeset for `chart-gl` **When** the main-branch workflow runs **Then** a "Version packages" PR exists containing the version bump and that changeset's entry in the changelog.
- **Given** two more PRs with changesets are merged **When** the workflow runs **Then** the same "Version packages" PR is updated to include all three entries and the combined bump.
- **Given** the "Version packages" PR is merged and licensing is cleared **When** the release workflow runs **Then** the new version appears on npm, and the npm page shows a provenance attestation linked to that workflow run.
- **Given** the release workflow published version N **When** the production docs site is opened **Then** it is the build of the released commit.

**Package contents**
- **Given** the release build **When** the tarball is inspected (for example with a dry-run pack) **Then** it contains the ESM output, type declarations, source maps and LICENSE with the upstream TimeChart notice, and nothing listed as excluded in requirement 6.
- **Given** the published `package.json` **When** it is inspected **Then** `exports` exposes only the root, `sideEffects` is `false`, and React and react-dom are peer dependencies `^18 || ^19`.
- **Given** a Next.js App Router project **When** it imports `ChartGL` from the published package inside a server component file **Then** the build succeeds, because the client boundary directive is preserved.

**Security**
- **Given** the repository and organisation secrets **When** they are listed **Then** no npm publish token exists.
- **Given** the release workflow definition **When** it is reviewed **Then** it requests the OIDC token permission only for the publish job.

**Release checklist**
- **Given** the checked-in checklist **When** a maintainer prepares a release **Then** it lists the throughput, browser-matrix, tree-shaking, CSP and licensing checks, each with how to perform it.
- **Given** the tree-shaking fixture **When** it is bundled **Then** searching the output finds no shader source from renderers other than gl-line.

**Blocked states**
- **Given** licensing has not been cleared **When** the pipeline is set up **Then** publishing to the public registry and the production docs deploy stay disabled. The Changesets and version-PR flow can run.

## 8. Frontend scope

All work is build, CI and release tooling for the client-side package and docs site, implemented by
the Frontend Expert.

- `.changeset/` configuration, and a GitHub Actions release workflow under `.github/workflows/`: version PR, publish with provenance, and production docs deploy.
- `chart-gl/package.json`: publish metadata, the `files` allow-list, and license fields.
- Repository LICENSE/NOTICE: add the upstream TimeChart notice, verbatim.
- The release checklist and rollback procedure, as a checked-in document.
- The tree-shaking fixture: a minimal consumer bundled during the release check. Whether it runs in CI or manually is an open question.
- No library source or docs content changes are expected beyond what packaging requires.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests
(Architecture §3, §5); this feature runs at build and CI time.

## 12. Security requirements

- No long-lived npm token. Publishing is OIDC trusted publishing with provenance, and the npm account uses 2FA (Architecture §11).
- The release workflow has least-privilege permissions. The OIDC token permission is scoped to the publish job.
- The lockfile is committed, and the release installs from it (Architecture §11 Supply chain).
- Release-time steps make network calls only to GitHub, npm and Vercel. The published package itself makes none (Architecture §5).
- No runtime dependency beyond the D3 submodules and React peers is published (Architecture §11). The tarball check verifies this.

## 13. Performance requirements

The release checklist verifies the targets of Architecture §4 through the performance page (FEAT-016). This feature defines no numbers of its own.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Publish fails (registry error, OIDC misconfiguration) | The workflow fails visibly. The docs production deploy for that release does not run, so the docs never describe an unpublished version |
| Docs deploy fails after a successful publish | The workflow fails visibly. The maintainer re-runs the deploy step; the published package is unaffected |
| A bad version is published | Rollback procedure: `npm deprecate` the version, then publish a patch |
| The "Version packages" PR is merged without the checklist being completed | Not mechanically prevented. Assumption; see §20 |

## 15. Edge cases

- A PR changes only the docs site: no changeset is needed and no version bump happens.
- Several changesets with different bump levels: the highest level wins (Changesets semantics).
- The npm name turns out to be taken: the scope decision changes the package name in `package.json` and in every docs install snippet. That's FEAT-001's scaffold plus this feature's metadata.

## 16. Dependencies

- **FEAT-001: required.** Supplies the workspace, package build configuration, CI, and the Vercel project configuration.
- **FEAT-016: soft.** The throughput check in the release checklist uses the performance page. The pipeline can be built without it, but a release can't complete the checklist until it exists.
- **External: npm.** A trusted-publisher configuration for the package, linking it to this repository's workflow. Configured by the maintainer on npmjs.com, with 2FA on the account.
- **External: GitHub Actions.** OIDC token permission available to the workflow.
- **External: Vercel.** The docs project connected in FEAT-001, used as the production deployment target.
- **Legal:** licensing clearance from the original owner of the non-upstream time-chart code (§4.3).

## 17. Out of scope

- **PR CI quality gates and docs previews:** FEAT-001.
- **Deleting `time-chart/`:** housekeeping tracked in `docs/features/README.md`.
- **Deciding which features ship in 0.1:** the user's decision.
- **Post-1.0 deprecation-warning policy:** Architecture §9; not needed while on 0.x.
- **CommonJS output** (AD-010), and **private registries**.

## 18. Test scenarios

- Merge a PR with a changeset, then two more: the version PR is created, then updated.
- Dry-run pack: inspect the tarball contents and `package.json` fields.
- Import the packed tarball into a scratch Next.js App Router project from a server component file: the build succeeds.
- Build the tree-shaking fixture and search for other renderers' shader sources: none found.
- Secrets audit: no npm token.
- After clearance, the first real publish: the provenance attestation is visible on npm, and production docs are deployed from the released commit.
- Rollback drill on docs: roll back to the previous production deployment with Vercel's Instant Rollback.

## 19. Definition of done

- [ ] Functional requirements implemented
- [ ] Acceptance criteria satisfied. The publish and production-deploy criteria are verified at the first release after licensing clearance
- [ ] Upstream TimeChart notice added verbatim and present in the tarball
- [ ] Release checklist and rollback procedure checked in
- [ ] Workflow permissions reviewed for least privilege; no npm token stored
- [ ] Docs updated where they mention installation or the package name
- [ ] No unit tests: this is tooling. Verification is by the dry-run and inspection scenarios above (AD-011 covers only `data/`, `transforms/`, `core/` and `react/`)

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Has the original owner cleared publishing the time-chart-derived code under this repo's MIT license and copyright holder? This covers the nucleotide, range-handle and group-label code that isn't in upstream TimeChart (Architecture §20) | **Yes**: blocks the first public publish and the production docs deploy. Pipeline setup can proceed | Repository owner, with the code's original owner |
| Is the npm name `chart-gl` available, or is a scope needed (Architecture §20)? | **Yes**: blocks the first publish. FEAT-001 also needs it before merge | Maintainer runs an npm registry lookup |
| Should the tree-shaking check run automatically in CI on every PR, or only manually at release (Architecture §14 lists it under manual)? | No | Maintainer decision |
| Should CI require a changeset on PRs that change the package, or leave it to review? | No | Maintainer decision |
| How does the release workflow trigger Vercel's production docs deploy, given that `main` doesn't deploy on its own (Architecture §20)? Options include the Vercel CLI from the workflow, with a Vercel token as a secret; a Vercel deploy hook; or a production branch that the workflow updates | **Yes**: for requirement 5 | Architect, before this feature is implemented |
| Should merging the version PR be mechanically gated on the release checklist (for example a required checkbox or approval), or rely on maintainer discipline (assumed)? | No | Maintainer decision |
| Docs previews deployed per PR may be publicly reachable before licensing is cleared. Owned by FEAT-001 §20; listed here because the same clearance unblocks both. | No for this feature | Repository owner, via FEAT-001 §20 |
