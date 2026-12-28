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

The overlap and portfolio lens tests reference `examples/nobodyworld-portfolio.topology.json`, `fixtures/portfolio/snapshot-a.json` and `fixtures/portfolio/snapshot-b.json`. The public checkout omits these historical inputs. Reproducing the provenance and comparison checks requires the original, authorized snapshots. Keep the full suite open until those inputs are available.
