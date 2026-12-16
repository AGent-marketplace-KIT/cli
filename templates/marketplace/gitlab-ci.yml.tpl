validate-marketplace:
  image: node:22
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
  script:
    - npx --yes @agmkit/cli@{{agmkVersion}} repair --check
    - npx --yes @agmkit/cli@{{agmkVersion}} build --check
