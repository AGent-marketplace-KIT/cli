name: Validate marketplace

on:
  push:
    branches: [main]
  pull_request:

jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - name: Check the marketplace (validate + repair rules)
        run: npx --yes @agmkit/cli@{{agmkVersion}} repair --check
      - name: Check tier-2 artifacts are fresh
        run: npx --yes @agmkit/cli@{{agmkVersion}} build --check
