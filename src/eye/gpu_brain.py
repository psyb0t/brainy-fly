"""Run the pretrained fly brain (flyvis) on the GPU, one step at a time, for many flies at once.

Usage: gpu_brain.py <fly number> <flies>. Reads brightness from stdin as 32-bit floats, flies times
columns per step. Answers each step on stdout with every fly's motion to the right and up per column,
then the firing of the eight motion cell types per column.
"""

import os
import sys

import numpy as np
import torch
from flyvis import NetworkView, device

STEP_SECONDS = 0.02
GREY = 0.5
GREY_SECONDS = 1.0
MOTION_CELLS = [f"{family}{side}" for family in ("T4", "T5") for side in "abcd"]
FLOAT_BYTES = 4


def main() -> None:
    fly, flies = sys.argv[1], int(sys.argv[2])
    # Libraries print to stdout too, so the answers get their own copy of it.
    answers = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    if device.type != "cuda":
        raise RuntimeError(f"no GPU, flyvis picked {device}")
    view = NetworkView(f"flow/0000/{fly}")
    network = view.init_network()
    decoder = view.init_decoder()["flow"].eval()
    kinds = network.connectome.nodes.type[:].astype(str)
    cells = torch.tensor(
        np.stack([np.flatnonzero(kinds == name) for name in MOTION_CELLS]), device=device
    )
    columns = cells.shape[1]
    state = network.steady_state(GREY_SECONDS, STEP_SECONDS, flies, value=GREY)
    size = flies * columns * FLOAT_BYTES
    while light := sys.stdin.buffer.read(size):
        if len(light) != size:
            raise EOFError("the last picture is cut short")
        picture = torch.tensor(np.frombuffer(light, np.float32), device=device)
        movie = picture.view(flies, 1, 1, columns)
        state = network.simulate(movie, STEP_SECONDS, initial_state=state, as_states=True)[-1]
        activity = state.nodes.activity.view(flies, 1, -1)
        flow = decoder(activity).view(flies, -1)
        firing = activity[:, 0, cells].relu().view(flies, -1)
        answers.write(torch.cat([flow, firing], dim=1).cpu().numpy().astype(np.float32).tobytes())
        answers.flush()


if __name__ == "__main__":
    with torch.inference_mode():
        main()
