"""Compare whole_fly.py with its authors' own run, then test smells and tastes on it.

Usage: check_whole_fly.py <directory with old.npz, new.npz and groups.npz>.
"""

import sys
import time
from pathlib import Path

import numpy as np
import torch

from whole_fly import WholeFly

RUN_MS = 1000.0
# The authors' saved sugar run drove its cells at 200 Hz.
AUTHOR_HZ = 200.0
REPEATS = 4
VINEGAR = ["DM1", "DM2", "DM4", "VA2", "VM2", "DP1m"]
STRONG_VINEGAR = [*VINEGAR, "DM5"]
CARBON_DIOXIDE = ["V"]
ROT = ["DA2"]
SENSES = ("ORN", "sugar", "bitter")


def smell(names: list[str], sides: str) -> list[str]:
    return [f"ORN_{name}_{side}" for name in names for side in sides]


TRIALS = {
    "nothing": ([], 0),
    "sugar 100": (["sugar_L", "sugar_R"], 100),
    "bitter 100": (["bitter_L", "bitter_R"], 100),
    "sugar+bitter": (["sugar_L", "sugar_R", "bitter_L", "bitter_R"], 100),
    "vinegar L 50": (smell(VINEGAR, "L"), 50),
    "vinegar R 50": (smell(VINEGAR, "R"), 50),
    "vinegar 50": (smell(VINEGAR, "LR"), 50),
    "vinegar 150": (smell(STRONG_VINEGAR, "LR"), 150),
    "CO2 100": (smell(CARBON_DIOXIDE, "LR"), 100),
    "rot 100": (smell(ROT, "LR"), 100),
}


def check_authors(home: Path) -> None:
    saved = np.load(home / "old.npz")
    brain = WholeFly(home / "old.npz", REPEATS)
    drive = torch.zeros(REPEATS, brain.cells, device="cuda")
    drive[:, torch.tensor(saved["sugar"]).cuda()] = AUTHOR_HZ
    begin = time.time()
    rates = brain.run(RUN_MS, drive).mean(0).cpu().numpy()
    print(f"{REPEATS} flies for 1 s took {time.time() - begin:.1f} s")
    theirs = saved["rates"]
    busy = (theirs > 1) | (rates > 1)
    match = np.corrcoef(theirs[busy], rates[busy])[0, 1]
    print(f"cells firing: theirs {(theirs > 1).sum()}, mine {(rates > 1).sum()}, match {match:.3f}")
    print(f"mouth cell MN9: theirs {theirs[saved['mouth']]} Hz, mine {rates[saved['mouth']]} Hz")


def try_senses(home: Path) -> None:
    saved = np.load(home / "groups.npz")
    groups = {name: torch.tensor(cells).cuda() for name, cells in saved.items()}
    brain = WholeFly(home / "new.npz", len(TRIALS))
    drive = torch.zeros(len(TRIALS), brain.cells, device="cuda")
    for fly, (names, rate) in enumerate(TRIALS.values()):
        for name in names:
            drive[fly, groups[name]] = rate
    begin = time.time()
    rates = brain.run(RUN_MS, drive)
    print(f"{len(TRIALS)} flies for 1 s took {time.time() - begin:.1f} s")
    shown = [name for name in groups if not name.startswith(SENSES)]
    print("Hz".ljust(14), *(name.rjust(8) for name in shown), "firing".rjust(8))
    for fly, name in enumerate(TRIALS):
        means = [f"{rates[fly, groups[group]].mean():8.1f}" for group in shown]
        print(name.ljust(14), *means, str(int((rates[fly] > 1).sum())).rjust(8))


if __name__ == "__main__":
    with torch.inference_mode():
        check_authors(Path(sys.argv[1]))
        try_senses(Path(sys.argv[1]))
