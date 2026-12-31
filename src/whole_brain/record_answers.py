"""Give the whole fly brain random smells, sights, tastes and wind and save how its cells answer.

Usage: record_answers.py <wiring.npz> <groups.npz> <seed> <answers.npz>
"""

import sys
import time
from pathlib import Path

import numpy as np
import torch

from whole_brain import INPUTS, Senses
from whole_fly import SECOND_MS, WholeFly

FLIES = 28
MOMENTS = 7
SETTLE_MS = 60.0
LISTEN_MS = 200.0
MOST_LOPSIDED = 0.8
# The strongest drive of each sense and how often it is there at all.
STRONGEST_HZ = {"smell": 110.0, "near": 80.0, "sudden": 80.0, "sugar": 100.0, "wind": 40.0}
SHARE = {"smell": 0.8, "near": 0.6, "sudden": 0.15, "sugar": 0.25, "wind": 0.25}


def random_senses(random: np.random.Generator) -> np.ndarray:
    """How hard each sense is driven, as moments by flies by INPUTS."""
    size = (MOMENTS, FLIES)
    felt = {"bitter": np.zeros(size)}
    for name, top in STRONGEST_HZ.items():
        level = random.uniform(0, top, size) * (random.random(size) < SHARE[name])
        if name in INPUTS:
            felt[name] = level
            continue
        lopsided = random.uniform(-MOST_LOPSIDED, MOST_LOPSIDED, size)
        felt[f"{name}_L"] = level * (1 - lopsided)
        felt[f"{name}_R"] = level * (1 + lopsided)
    return np.stack([felt[name] for name in INPUTS], axis=-1).astype(np.float32)


def main(wiring: Path, groups_path: Path, seed: int, answers: Path) -> None:
    groups = np.load(groups_path)
    senses = Senses(groups)
    felt = random_senses(np.random.default_rng(seed))
    brain = WholeFly(wiring, FLIES, seed)
    commands = torch.tensor(groups["commands"]).cuda()
    rates, watched = [], []
    begin = time.time()
    for moment in felt:
        drive = senses.drive(brain, torch.tensor(moment).cuda())
        brain.run(SETTLE_MS, drive)
        fired = brain.run(LISTEN_MS, drive) * SECOND_MS / LISTEN_MS
        rates.append(fired[:, commands].cpu().numpy())
        means = [fired[:, cells].mean(1) for cells in senses.watched.values()]
        watched.append(torch.stack(means, dim=1).cpu().numpy())
    print(f"seed {seed}: {time.time() - begin:.0f} s")
    np.savez_compressed(answers, felt=felt, rates=np.stack(rates), watched=np.stack(watched))


if __name__ == "__main__":
    with torch.inference_mode():
        main(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]), Path(sys.argv[4]))
