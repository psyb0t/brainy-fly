"""Learn how the near-thing cells should pool the motion cells, so they fire for things up close.

The cells' square roots go in. Usage: fit_near.py <near.json> <rows.bin>... The last file is only for testing.
"""

import json
import sys
from pathlib import Path

import numpy as np
import torch

CELLS = 8 * 721
SIDES = ["left", "right"]
RIDGES = [100.0, 300.0, 1000.0, 3000.0]
# Nearness is capped here, so touching something does not outweigh everything else.
NEAREST = 0.8
# Nearness from which something is right there, and below which there is nothing.
IS_NEAR = 0.25
IS_CLEAR = 0.05
DECIMALS = 5


def load(path: str) -> torch.Tensor:
    return torch.tensor(np.fromfile(path, np.float32).reshape(-1, CELLS + len(SIDES))).cuda()


def main(target: Path, paths: list[str]) -> None:
    *lessons, exam = [load(path) for path in paths]
    rows = torch.cat(lessons)
    cells, wanted = rows[:, :CELLS].clamp(min=0).sqrt(), rows[:, CELLS:].clamp(0, NEAREST)
    tested, real = exam[:, :CELLS].clamp(min=0).sqrt(), exam[:, CELLS:].clamp(0, NEAREST)
    middle, means = cells.mean(0), wanted.mean(0)
    # One spread for all keeps silent cells from being blown up.
    spread = cells.std()
    inputs = ((cells - middle) / spread).double()
    likeness = inputs @ inputs.T
    print(f"{len(rows)} lessons, {len(exam)} new moments")
    best = None
    for ridge in RIDGES:
        loaded = likeness + ridge * torch.eye(len(rows), device="cuda", dtype=torch.float64)
        shares = torch.linalg.solve(loaded, (wanted - means).double())
        weights = (inputs.T @ shares / spread).float()
        said = (tested - middle) @ weights + means
        both = [torch.stack([said[:, side], real[:, side]]) for side in range(len(SIDES))]
        matches = [float(torch.corrcoef(pair)[0, 1]) for pair in both]
        print(f"ridge {ridge:.0f}: match", np.round(matches, 2))
        if best is None or sum(matches) > best[0]:
            best = (sum(matches), weights, means - middle @ weights, said)
    _, weights, offsets, said = best
    for side, name in enumerate(SIDES):
        near = said[real[:, side] > IS_NEAR, side]
        clear = said[real[:, side] < IS_CLEAR, side]
        higher = (near[:, None] > clear[None]).float().mean()
        spots = [np.percentile(part.cpu(), [10, 50, 90]).round(2) for part in (near, clear)]
        print(f"{name}: {len(near)} near {spots[0]}, clear {spots[1]}, reads higher {higher:.0%}")
    saved = {
        "weights": weights.T.cpu().numpy().astype(float).round(DECIMALS).tolist(),
        "offsets": offsets.tolist(),
    }
    target.write_text(json.dumps(saved))


if __name__ == "__main__":
    main(Path(sys.argv[1]), sys.argv[2:])
