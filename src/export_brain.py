"""Save one pretrained fly as JSON for brain.js, with a movie's answers to check the copy against.

Usage: export_brain.py <fly number> <brain.json> <answers.json>.
"""

import json
import sys
from pathlib import Path

import numpy as np
import torch
from flyvis import NetworkView

STEP_SECONDS = 0.02
GREY = 0.5
CHECK_STEPS = 40
CHECK_FRAME_STEPS = 4
KERNEL_REACH = 2
SEED = 1


def check_movie(columns: int) -> torch.Tensor:
    """Random brightness that changes every few steps, shaped movie, step, 1, column."""
    random = torch.Generator().manual_seed(SEED)
    frames = torch.rand(CHECK_STEPS // CHECK_FRAME_STEPS, columns, generator=random)
    return frames.repeat_interleave(CHECK_FRAME_STEPS, dim=0)[None, :, None]


def list_synapses(network: torch.nn.Module, names: list[str]) -> list[list[float]]:
    """Every distinct connection: source type, target type, column step u and v, strength."""
    edges = network.connectome.edges
    strength = network._param_api().edges.weight.detach().cpu().numpy()
    number = {name: place for place, name in enumerate(names)}
    source = np.array([number[name] for name in edges.source_type[:].astype(str)])
    target = np.array([number[name] for name in edges.target_type[:].astype(str)])
    keys = np.stack([source, target, edges.du[:], edges.dv[:]], axis=1).astype(int)
    distinct, first = np.unique(keys, axis=0, return_index=True)
    return [
        [*key, float(value)] for key, value in zip(distinct.tolist(), strength[first], strict=True)
    ]


def main() -> None:
    fly, target, answers = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
    view = NetworkView(f"flow/0000/{fly}")
    network = view.init_network()
    decoder = view.init_decoder()["flow"].eval()
    nodes = network.connectome.nodes
    kinds = nodes.type[:].astype(str)
    names = list(dict.fromkeys(kinds.tolist()))
    where = {}
    for name in names:
        mine = kinds == name
        where[name] = list(zip(nodes.u[:][mine].tolist(), nodes.v[:][mine].tolist(), strict=True))
    counts = [len(found) for found in where.values()]
    if (kinds != np.repeat(names, counts)).any():
        raise ValueError("the cells are not grouped by type")
    eye = where[names[0]]
    place = {column: number for number, column in enumerate(eye)}
    # A few types skip columns. The others hold every column, in the same order.
    sparse = {name: [place[at] for at in found] for name, found in where.items() if found != eye}
    columns = len(eye)
    params = network._param_api().nodes
    first = np.cumsum([0, *counts[:-1]])
    weights = {name: value.tolist() for name, value in decoder.state_dict().items()}
    brain = {
        "fly": fly,
        "types": names,
        "u": [u for u, _ in eye],
        "v": [v for _, v in eye],
        "sparse": sparse,
        "bias": params.bias.detach().cpu()[first].tolist(),
        "slowness": params.time_const.detach().cpu()[first].tolist(),
        "synapses": list_synapses(network, names),
        "receptors": network.connectome.input_cell_types[:].astype(str).tolist(),
        "read": network.connectome.output_cell_types[:].astype(str).tolist(),
        "reach": KERNEL_REACH,
        "decoder": weights,
    }
    target.write_text(json.dumps(brain, separators=(",", ":")))

    movie = check_movie(columns)
    grey = torch.full((1, 1, 1, columns), GREY)
    network.stimulus.zero(*grey.shape[:2])
    network.stimulus.add_input(grey)
    state = network.steady_state(1.0, STEP_SECONDS, 1, value=GREY)
    activity = network.simulate(movie, STEP_SECONDS, initial_state=state)
    flow = decoder(activity)
    answers.write_text(
        json.dumps(
            {
                "movie": movie[0, :, 0].tolist(),
                "activity": activity[0, -1].tolist(),
                "flow": flow[0, -1].tolist(),
                "connections": len(network.connectome.edges.du[:]),
            }
        )
    )
    print(f"{len(names)} types, {columns} columns, {len(brain['synapses'])} distinct synapses")
    print(f"{target} {target.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    with torch.inference_mode():
        main()
