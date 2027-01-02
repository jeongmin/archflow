# Third-party notices

The Archflow code is under the [MIT License](LICENSE). The icons below were not made by Archflow and are subject to the terms of their respective sources.

The npm package `@anitoy/archflow` carries these icons inlined in the JavaScript under `dist/`, and so does the published editor, whose `licenses.txt` has this notice and the licenses of the libraries it contains. The file paths below are paths in the [repository](https://github.com/jeongmin/archflow).

## AWS Architecture Icons

- **Files:** 8 PNGs in `packages/icons/assets/aws/` (`apigw`, `bedrock`, `cloudwatch`, `ec2`, `ecr`, `lambda`, `rds`, `s3`).
  `packages/icons/src/registry.generated.ts` contains the same files encoded as base64.
- **Source:** [AWS Icons for PlantUML](https://github.com/awslabs/aws-icons-for-plantuml) (commit `e26e2c0`), Copyright Amazon.com, Inc. or its affiliates.
- **License:** [CC BY-ND 2.0](https://creativecommons.org/licenses/by-nd/2.0/). The full text is in [`packages/icons/assets/aws/LICENSE`](packages/icons/assets/aws/LICENSE) (`licenses/aws-icons-LICENSE` in the npm package).
- **Changes:** only the file names were changed; the artwork was not modified. When redistributing, do not modify them, and keep this notice with them.

These icons are not covered by the MIT License. AWS and the names of its services are trademarks of Amazon.com, Inc. or its affiliates.
Archflow is not affiliated with or endorsed by AWS.

## Simple Icons

The `anthropic`, `claude`, `docker`, `gitlab`, `metabase` and `nginx` icons in `packages/icons/assets/`
come from [Simple Icons](https://simpleicons.org/). The Simple Icons SVGs are distributed under [CC0 1.0](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md),
but the trademarks each logo represents belong to their respective owners. Follow each owner's brand guidelines when using a trademark.

`packages/icons/src/registry.generated.ts` also contains a light variant of `anthropic` for dark mode, which differs only in its fill color.

The `circle` and `user` icons are shapes drawn by Archflow and are under the MIT License.
