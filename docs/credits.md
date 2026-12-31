# Credits

The meadow and the trading page run on other people's published work. If you use this repository in anything you publish, cite them, not me.

## The whole brain

Shiu, P.K., Sterne, G.R., Spiller, N. et al. "A Drosophila computational brain model reveals sensorimotor processing." Nature 634, 210-219 (2024).

- Code: https://github.com/philshiu/Drosophila_brain_model at commit `91bdd1e7dcf193f3e7ca5a8933497fcef63b7960`, MIT license.
- `src/whole_brain/whole_fly.py` is my PyTorch rewrite of their model, with their parameters.

## The eye

Lappalainen, J.K., Tschopp, F.D., Prakhya, S. et al. "Connectome-constrained networks predict neural activity across the fly visual system." Nature 634, 1132-1140 (2024).

- Code and trained models: https://github.com/TuragaLab/flyvis at commit `0a69fa2fc8e1bfe1d837d722c252ab5f5d6fcbfa`, MIT license.

## The wiring data

FlyWire, the whole-brain wiring map of an adult female fruit fly, version 783.

- Dorkenwald, S., Matsliah, A., Sterling, A.R. et al. "Neuronal wiring diagram of an adult brain." Nature 634, 124-138 (2024).
- Schlegel, P., Yin, Y., Bates, A.S. et al. "Whole-brain annotation and multi-connectome cell typing of Drosophila." Nature 634, 139-152 (2024).
- Cell annotations: https://github.com/flyconnectome/flywire_annotations at commit `a83b2776d60d5764cef36b927f5f9679c16c47a2`.
- FlyWire's data is licensed CC BY-NC 4.0: you may share and adapt it with credit, but not for commercial use. The page in `website/` is built from it and carries the same restriction. FlyWire's citing guidelines are at https://flywire.ai/guidelines.

## The body

Vaxenburg, R., Siwanowicz, I., Merel, J. et al. "Whole-body physics simulation of fruit fly locomotion." Nature (2025).

- Code and model: https://github.com/TuragaLab/flybody at commit `d015e9bfe441bd90ae431bac24c55cb74bdbce26`, Apache 2.0 license. The page draws a thinned copy of its meshes.

## The trading page

- The EURUSD hourly bars, spreads, swaps and commission on the trading page are the broker RoboForex's, read from my own market data service. `make market` rebuilds them from any service with the same endpoints, or from a CSV or Parquet file.
- Reading four stochastics, (9,3), (14,3), (40,4) and (60,10), together for oversold and overbought, and the 36-bar time stop, follow John Kurisko's quad stochastic setup.

## Libraries

PyTorch, NumPy and pandas run the brains. three.js draws the meadow, esbuild bundles the page and AssemblyScript compiles the eye's inner loop. The exact versions are in `requirements.lock`, `requirements-torch.lock` and `pnpm-lock.yaml`.
