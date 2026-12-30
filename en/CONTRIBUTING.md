[Tiếng Việt](../CONTRIBUTING.md) · **English**

# Contributing to Pumo

Read the [handbook](docs/guides/README.md) and [project overview](README.md) first.

1. Open or claim an issue. Define the scope and acceptance criteria using the appropriate issue template.
2. Create a branch from `main` and preserve any existing work.
3. Make small changes. Update the documentation and the relevant AI log.
4. Run lint, type checking, tests, build and `pnpm docs:check`. Run browser tests for UI changes. Record actual commands and results in accordance with the [testing guide](docs/guides/testing-guide.md).
5. Review the diff. Stage only related files and commit one logical change at a time.
6. Link the issue in your PR. Describe the reason for the change, what you verified and any limitations.
7. Address review feedback. Merge only after review and required checks pass.

## Branches, commits and PRs

Use English kebab-case branch names such as `feat/186-optional-purpose`. Use `<type>(<scope>): <short description>` for commits. Pick a descriptive PR title and link the relevant issue.

## Implementation

Use TypeScript for the web app, C# for the .NET 10 backend and Python 3.12 for Pumi Agent. Keep domain logic separate from ASP.NET endpoints and React components. Validate requests at the API boundary. Web Zod schemas live in `apps/web/src/app/models/`.

Keep database credentials and AI secrets out of frontend code, commits, dependency directories and build output. Document the purpose of each source file, and describe functions and classes with JSDoc, XML documentation or Google-style Python docstrings. Include parameters and return values.

## Documentation and AI use

Write the Vietnamese source concisely and keep technical identifiers in English. Use kebab-case Markdown names, relative links and meaningful image captions. Place images in `assets/`. Follow each course report’s `index.md` and let Pandoc number sections.

Disclose AI help with analysis, design, code, tests and documentation in your [personal log](docs/ai-logs/README.md). You are responsible for understanding, verifying and correcting your work. Preserve the original course materials on `archive/course-references`.

## Bilingual pages

Update the matching file under `en/` and verify both language links when editing a Vietnamese Markdown page. For example, the [Lab guide](docs/guides/lab.md) lives at `en/docs/guides/lab.md` in English. Link to translated pages and reuse original images. Preserve IDs, field names, commands and dated evidence. See the [audit scope](docs/audit.md).
