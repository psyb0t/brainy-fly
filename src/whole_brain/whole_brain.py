"""Run the whole fly brain on the GPU, one step at a time, for many flies at once.

Usage: whole_brain.py <wiring.npz> <groups.npz> <readout.npz> <flies>. Reads INPUTS as 32-bit floats
per fly and step from stdin, each how hard that sense drives its cells, in Hz. Answers each step on
stdout with OUTPUTS as 32-bit floats per fly.
"""

import math
import os
import sys
from pathlib import Path

import numpy as np
import torch

from whole_fly import SECOND_MS, WholeFly

STEP_MS = 20.0
SMOOTH_MS = 200.0
# near: something close on that side. sudden: something rushing at the fly.
INPUTS = ["smell_L", "smell_R", "near_L", "near_R", "sudden", "sugar", "bitter", "wind"]
READ = ["smell side", "smell strength", "too strong", "near side"]
FOOD_SMELL = ["DM1", "DM2", "DM4", "VA2", "VM2", "DP1m"]
# These smell cells only join in when vinegar is strong.
STRONG_SMELL = ["DM5"]
STRONG_FROM_HZ = 50.0
STRONG_GAIN = 2.0
SIDES = "LR"
ON_BOTH_SIDES = {"sudden": "LPLC2", "sugar": "sugar", "bitter": "bitter", "wind": "wind"}
WATCHED = {
    "land": ["DNp07_L", "DNp07_R"],
    "jump": ["DNp01_L", "DNp01_R"],
    "eat": ["mouth_L", "mouth_R", "gulp_L", "gulp_R"],
}
OUTPUTS = [*READ, *WATCHED, "commands", "firing"]
FLOAT_BYTES = 4


class Senses:
    """Turns how hard each sense is driven into a drive for every cell."""

    def __init__(self, groups: np.lib.npyio.NpzFile) -> None:
        def cells(names: list[str]) -> torch.Tensor:
            return torch.tensor(np.concatenate([groups[name] for name in names])).cuda()

        self.strong = [cells([f"ORN_{name}_{side}" for name in STRONG_SMELL]) for side in SIDES]
        self.watched = {name: cells(members) for name, members in WATCHED.items()}
        self.cells = {
            sense: cells([f"{name}_{side}" for side in SIDES])
            for sense, name in ON_BOTH_SIDES.items()
        }
        for side in SIDES:
            self.cells[f"near_{side}"] = cells([f"LPLC4_{side}"])
            self.cells[f"smell_{side}"] = cells([f"ORN_{name}_{side}" for name in FOOD_SMELL])

    def drive(self, brain: WholeFly, felt: torch.Tensor) -> torch.Tensor:
        drive = torch.zeros(brain.flies, brain.cells, device="cuda")
        for number, sense in enumerate(INPUTS):
            drive[:, self.cells[sense]] = felt[:, number, None]
        for number, cells in enumerate(self.strong):
            drive[:, cells] = too_strong(felt[:, number, None])
        return drive


def too_strong(smell: torch.Tensor) -> torch.Tensor:
    return (smell - STRONG_FROM_HZ).clamp(min=0) * STRONG_GAIN


def main(wiring: Path, groups_path: Path, readout_path: Path, flies: int) -> None:
    # Libraries print to stdout too, so the answers get their own copy of it.
    answers = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    groups = np.load(groups_path)
    senses = Senses(groups)
    commands = torch.tensor(groups["commands"]).cuda()
    readout = np.load(readout_path)
    speakers = torch.tensor(readout["cells"]).cuda()
    weights = torch.tensor(readout["weights"], dtype=torch.float32).cuda()
    offsets = torch.tensor(readout["offsets"], dtype=torch.float32).cuda()
    brain = WholeFly(wiring, flies)
    smooth = torch.zeros(flies, brain.cells, device="cuda")
    keep = math.exp(-STEP_MS / SMOOTH_MS)
    size = flies * len(INPUTS) * FLOAT_BYTES
    while packet := sys.stdin.buffer.read(size):
        if len(packet) != size:
            raise EOFError("the last step is cut short")
        felt = torch.tensor(np.frombuffer(packet, np.float32)).cuda().view(flies, -1)
        fired = brain.run(STEP_MS, senses.drive(brain, felt))
        smooth = keep * smooth + (1 - keep) * fired * SECOND_MS / STEP_MS
        read = smooth[:, speakers] @ weights + offsets
        watched = [smooth[:, cells].mean(1) for cells in senses.watched.values()]
        totals = [smooth[:, commands].sum(1), (fired > 0).sum(1)]
        answer = torch.cat([read, torch.stack([*watched, *totals], dim=1)], dim=1)
        answers.write(answer.cpu().numpy().astype(np.float32).tobytes())
        answers.flush()


if __name__ == "__main__":
    with torch.inference_mode():
        main(*(Path(path) for path in sys.argv[1:4]), int(sys.argv[4]))
