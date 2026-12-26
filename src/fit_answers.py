"""Learn to read what the brain tells the body from the cells that run from one to the other.

Usage: fit_answers.py <groups.npz> <readout.npz> <answers.npz>... The last file is only for testing.
"""

import sys

import numpy as np

from whole_brain import INPUTS, READ, STRONG_FROM_HZ, STRONG_GAIN, WATCHED

RIDGE = 100.0
CLEAR_HZ = 15.0


def load(path: str) -> dict[str, np.ndarray]:
    saved = np.load(path)
    felt = saved["felt"].reshape(-1, len(INPUTS))
    smell, near = felt[:, :2], felt[:, 2:4]
    strong = (np.clip(smell - STRONG_FROM_HZ, 0, None) * STRONG_GAIN).mean(1)
    wanted = [smell[:, 1] - smell[:, 0], smell.mean(1), strong, near[:, 1] - near[:, 0]]
    return {
        "felt": felt,
        "wanted": np.stack(wanted, axis=1),
        "rates": saved["rates"].reshape(len(felt), -1),
        "watched": saved["watched"].reshape(len(felt), -1),
    }


def main(groups: str, target: str, paths: list[str]) -> None:
    *lessons, exam = [load(path) for path in paths]
    rates = np.concatenate([lesson["rates"] for lesson in lessons])
    wanted = np.concatenate([lesson["wanted"] for lesson in lessons])
    used = rates.std(0) > 0
    middle, spread = rates[:, used].mean(0), rates[:, used].std(0)
    inputs = (rates[:, used] - middle) / spread
    means = wanted.mean(0)
    square = inputs.T @ inputs + RIDGE * np.eye(inputs.shape[1])
    weights = np.linalg.solve(square, inputs.T @ (wanted - means)) / spread[:, None]
    offsets = means - middle @ weights
    said = exam["rates"][:, used] @ weights + offsets
    print(f"{len(rates)} lessons, {len(said)} new moments, {used.sum()} cells")
    for part, name in enumerate(READ):
        real = exam["wanted"][:, part]
        clear = np.abs(real) > CLEAR_HZ
        side = (np.sign(said[clear, part]) == np.sign(real[clear])).mean()
        ending = f", right side {side:.0%} of {clear.sum()}" if "side" in name else ""
        print(f"{name}: match {np.corrcoef(said[:, part], real)[0, 1]:.2f}{ending}")
    print("how the watched cells follow", INPUTS)
    felt = np.concatenate([part["felt"] for part in [*lessons, exam]])
    watched = np.concatenate([part["watched"] for part in [*lessons, exam]])
    drives = [place for place in range(len(INPUTS)) if felt[:, place].any()]
    for part, name in enumerate(WATCHED):
        follows = [np.corrcoef(felt[:, place], watched[:, part])[0, 1] for place in drives]
        text = " ".join(f"{INPUTS[place]} {value:.2f}" for place, value in zip(drives, follows))
        print(f"{name}: {text}, loudest {watched[:, part].max():.0f} Hz")
    np.savez(target, cells=np.load(groups)["commands"][used], weights=weights, offsets=offsets)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3:])
