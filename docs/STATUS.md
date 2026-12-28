# Topology Studio · Current scope

Map relationships between projects, resources and outcomes using synthetic examples.

Use synthetic fixtures. Prepare the pinned tools before building. Browser acceptance requires separately provisioned tooling.

## Validation boundaries

Start with the [source instructions](../README.md) and the [example or implementation](../examples/asset-routes.json). Compare the observed result with the expected behavior before relying on it.

Run the tool preparation step after installation. Keep the compiler and browser automation tools separate.

Run `python scripts/check-public-source.py` with Python 3.10 or later for an offline link and inventory check. It does not install dependencies, start a service or validate application behavior.

## Test references

- [`tests/cli/cli.test.cjs`](../tests/cli/cli.test.cjs)
- [`tests/cli/scenarios.test.cjs`](../tests/cli/scenarios.test.cjs)
- [`tests/cli/template-reconciliation.test.cjs`](../tests/cli/template-reconciliation.test.cjs)

## Reporting results

Record the commit, operating system, tool versions, exact command and observed output. Distinguish source checks from interactive use, installation and release qualification. Mark checks that require unavailable inputs as unverified.

## Historical portfolio tests

The public suite uses [fictional inputs](../tests/helpers/portfolio.cjs) to exercise native workspaces and four import steps. It checks stale observations, local edits, frozen lifecycle notes, named ports and export privacy. The preset identifiers are part of the test contract. None of the simulated revisions, dates or observations are evidence about an actual repository.

To replay the same assertions on authorized historical inputs, use an isolated offline checkout. Supply `examples/nobodyworld-portfolio.topology.json` and `fixtures/portfolio/snapshot-{a,b,conflict,partial}.json`. Set `TOPOLOGY_PORTFOLIO_HISTORY=1` for the test process and run `npm run validate`. Missing files fail this mode. Keep these files out of source control. This replay remains unverified.
