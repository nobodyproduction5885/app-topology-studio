# Topology Studio

**Developer tool** · Source under review

Map relationships between projects, resources and outcomes using synthetic examples.

[Current scope](docs/STATUS.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Notices](THIRD-PARTY-NOTICES.md)

## Try a small example

Start with [`examples/asset-routes.json`](examples/asset-routes.json).

Follow one asset route from a provider to an outcome. Check that missing dependencies remain visible. Tool preparation verifies the compiler inputs before copying them.

## Scope and data

Use synthetic fixtures. Prepare the pinned tools before building. Browser acceptance requires separately provisioned tooling.

Use fictional inputs in a separate workspace. Keep credentials, personal data, exports and backups outside the checkout.

## Check the source

Use Node 24.18 or a compatible later 24.x release and npm. See [package scripts](package.json) for the available checks. Start in a clean checkout at the repository root.

```sh
npm ci --ignore-scripts
npm run prepare:tools
npm run build
node --test tests/core/portfolio-scale-layout.test.cjs tests/core/worker-scale.test.cjs
```

The selected scale tests use the bundled synthetic data. The full test suite also needs [three historical portfolio files](docs/STATUS.md#historical-portfolio-tests) absent from this edition.

Run the tool preparation step after installation. Keep the compiler and browser automation tools separate.

These checks cover selected components. See [validation boundaries](docs/STATUS.md) before using the results to assess a release.

## License

[Source-available evaluation](LICENSE) applies to the original project material. Third-party components retain their own terms.
