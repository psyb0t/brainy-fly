# Code conventions

These follow the code in `src/` as it is.

- **CODE1:** Python is formatted and linted with ruff at 100 columns (`ruff.toml`); JavaScript, TypeScript and HTML with prettier at 100 columns (`.prettierrc.json`). `make lint` must pass.
- **CODE2:** Every script opens with a comment or docstring that says what it does and gives its `Usage:` line with every argument. Keep it in step with the Makefile recipe that calls it.
- **CODE3:** Numbers that mean something are named constants at the top of the file, with their unit in the name or a comment: `STEP_MS`, `LAND_HZ`, `CRUISE_HEIGHT` in centimetres. Lengths are centimetres, rates are Hz, times are seconds unless the name says ms.
- **CODE4:** Comments say why in plain words: what a value was measured from, which published parameter it copies, what the original does differently. See the comments above the constants in `src/whole_brain/whole_fly.py` and `src/meadow/wanderer.js`.
- **CODE5:** Research scripts print their results (scores, matches, counts) to stdout as their output. Errors are raised, never swallowed.
- **CODE6:** Every build step is a Makefile file target that runs in the dev image. A new step gets a target, writes under `data/`, and lists its real inputs as prerequisites.
- **CODE7:** Downloads are pinned: Git repositories to full commit SHAs in `scripts/fetch.sh`, single files to a SHA-256 checksum, Python packages through the hashed `requirements*.lock`, JavaScript through `pnpm-lock.yaml`.
- **CODE8:** Public docs separate the published models from what this repository adds. Any number quoted about the fly's behavior comes from the committed page's recording, and a change that moves it updates `README.md`, `docs/story.md` and `docs/how-it-works.md` in the same change.
