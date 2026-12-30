"""The whole fly brain of Shiu et al. (Nature 2024) on the GPU, for several flies at once.

Same equations and constants as https://github.com/philshiu/Drosophila_brain_model: every cell leaks,
fires at a threshold and passes its synapse counts on. Nothing in it is trained.

The GPU never waits for the CPU inside a run. Each 0.1 ms step updates every cell in one fused
pass, then hands the spikes it found to their synapses through buffers of a fixed size. Each block
of CHUNK_STEPS steps is recorded once as a CUDA graph and replayed. If a step fires more than the
buffers hold, the block is run again with bigger ones, so no spike is ever dropped.
"""

import math
from pathlib import Path

import numpy as np
import torch

STEP_MS = 0.1
MEMBRANE_MS = 20.0
SYNAPSE_MS = 5.0
# 2.2 ms of rest: this loop counts the step after the spike as the first one.
REFRACTORY_STEPS = 21
DELAY_STEPS = 18
THRESHOLD_MV = 7.0  # above rest
SYNAPSE_MV = 0.275
# The authors' outside kick: one synapse scaled by 250, enough to make a cell fire.
KICK_MV = SYNAPSE_MV * 250
SECOND_MS = 1000.0
KEEP_VOLTAGE = math.exp(-STEP_MS / MEMBRANE_MS)
KEEP_CURRENT = math.exp(-STEP_MS / SYNAPSE_MS)
SHARE = SYNAPSE_MS / (SYNAPSE_MS - MEMBRANE_MS) * (KEEP_CURRENT - KEEP_VOLTAGE)
# 20 ms, one step of whole_brain.py, is recorded as one graph.
CHUNK_STEPS = 200
# Steps run before recording a graph, as PyTorch asks, so the compiled passes and memory are ready.
WARM_STEPS = 3
# Room per fly in one step, measured under full smell on the calmed wiring: 13 spikes reaching
# 2600 synapses on average, at most 31 spikes for one fly. The synapse room also holds one spike of
# the cell with the most synapses on top.
SPIKES_PER_FLY = 256
SYNAPSES_PER_FLY = 6144
DRIVEN_PER_FLY = 4096
GROWTH = 2


@torch.compile(fullgraph=True, dynamic=False)
def update_cells(
    voltage: torch.Tensor,
    current: torch.Tensor,
    resting: torch.Tensor,
    incoming: torch.Tensor,
    driven: torch.Tensor,
) -> torch.Tensor:
    """One step for every cell, in place: leak, take in what arrived, fire and reset.

    Returns which cells fired. The outside kick comes after, on the driven cells only.
    """
    awake = resting <= 0
    leaked = voltage * KEEP_VOLTAGE + current * SHARE
    voltage_now = torch.where(awake, leaked, voltage)
    # Input reaching a resting cell is lost, as in the original.
    current_now = torch.where(awake, current * KEEP_CURRENT + incoming, current)
    spiking = (voltage_now > THRESHOLD_MV) & awake
    # A cell driven from outside has no rest after firing, as in the original.
    rest = torch.where(driven, 0, REFRACTORY_STEPS).to(resting.dtype)
    voltage.copy_(torch.where(spiking, 0.0, voltage_now))
    current.copy_(torch.where(spiking, 0.0, current_now))
    resting.copy_(torch.where(spiking, rest, (resting - 1).clamp(min=0)))
    incoming.zero_()
    return spiking


@torch.compile(fullgraph=True, dynamic=False)
def synapses_of(
    spikes: torch.Tensor,
    count: torch.Tensor,
    first: torch.Tensor,
    target: torch.Tensor,
    weight: torch.Tensor,
    places: torch.Tensor,
    cells: int,
    size: int,
) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    """Where every synapse of these spikes lands, and how hard, without asking how many there are.

    Returns the cells, the weights and whether the synapse room was too small. Unused slots land
    past the last cell, each at its own place, with weight 0.
    """
    real = spikes < size
    source = torch.where(real, spikes % cells, cells)
    fly_start = torch.where(real, spikes - source, 0)
    counts = count[source]
    ends = counts.cumsum(0)
    # Each synapse slot finds the spike it belongs to; slots past the last one stay unused.
    owner = torch.searchsorted(ends, places, right=True)
    used = owner < spikes.shape[0]
    owner = owner.clamp(max=spikes.shape[0] - 1)
    place = places - ends[owner] + counts[owner] + first[source[owner]]
    link = torch.where(used, place, target.shape[0] - 1)
    cell = torch.where(used, fly_start[owner] + target[link], size + places)
    return cell, weight[link], ends[-1] > places.shape[0]


class WholeFly:
    """Cells are counted from rest, so the resting and reset voltage is 0."""

    def __init__(self, wiring: Path, flies: int, seed: int = 0) -> None:
        saved = np.load(wiring)
        self.ids = saved["ids"]
        self.flies = flies
        self.cells = len(self.ids)
        self.size = flies * self.cells
        order = np.argsort(saved["source"], kind="stable")
        counts = np.bincount(saved["source"], minlength=self.cells)
        # One extra cell with no synapses stands for an empty spike slot, and one extra synapse
        # of weight 0, the last, for an unused synapse slot.
        self.count = torch.tensor(np.append(counts, 0)).cuda()
        self.first = torch.tensor(np.concatenate([[0], np.cumsum(counts)])).cuda()
        targets = np.append(saved["target"][order], 0).astype(np.int64)
        weights = np.append(saved["weight"][order], 0).astype(np.float32) * SYNAPSE_MV
        self.target = torch.tensor(targets).cuda()
        self.weight = torch.tensor(weights).cuda()
        self.random = torch.Generator("cuda").manual_seed(seed)
        self.voltage = torch.zeros(self.size, device="cuda")
        self.current = torch.zeros(self.size, device="cuda")
        self.resting = torch.zeros(self.size, dtype=torch.int8, device="cuda")
        self.driven = torch.zeros(self.size, dtype=torch.bool, device="cuda")
        self.slot = torch.zeros(1, dtype=torch.int64, device="cuda")
        self.overflow = torch.zeros((), dtype=torch.bool, device="cuda")
        self.spike_room = flies * SPIKES_PER_FLY
        self.synapse_room = flies * SYNAPSES_PER_FLY + int(counts.max())
        self.driven_room = flies * DRIVEN_PER_FLY
        self.graph: torch.cuda.CUDAGraph | None = None
        self.make_buffers()
        self.make_kick_buffers()

    def make_buffers(self) -> None:
        """The spike and synapse buffers. Their room past the cells takes the empty slots' writes,
        each at its own place, so they never queue up on one address."""
        self.waiting = torch.full(
            (DELAY_STEPS, self.spike_room), self.size, dtype=torch.int64, device="cuda"
        )
        self.spike_places = torch.arange(self.spike_room, device="cuda")
        self.places = torch.arange(self.synapse_room, device="cuda")
        self.incoming_room = torch.zeros(self.size + self.synapse_room, device="cuda")
        self.incoming = self.incoming_room[: self.size]
        fired = getattr(self, "fired", torch.zeros(self.size, device="cuda"))
        self.fired_room = torch.zeros(self.size + self.spike_room, device="cuda")
        self.fired = self.fired_room[: self.size]
        self.fired.copy_(fired)
        self.graph = None

    def make_kick_buffers(self) -> None:
        self.kicked = torch.zeros(self.driven_room, dtype=torch.int64, device="cuda")
        self.chance = torch.zeros(self.driven_room, device="cuda")
        self.graph = None

    def run(self, milliseconds: float, drive: torch.Tensor) -> torch.Tensor:
        """Run on. drive is every cell's outside firing rate in Hz, flies by cells.

        Returns how often each cell fired.
        """
        flat = drive.flatten()
        self.driven.copy_(flat > 0)
        driven = self.driven.nonzero()[:, 0]
        while len(driven) > self.driven_room:
            self.driven_room *= GROWTH
            self.make_kick_buffers()
        # Empty kick slots have no chance of a kick and point at different cells, so their adds of
        # 0 never queue up on one address.
        torch.arange(self.driven_room, out=self.kicked)
        self.chance.zero_()
        self.kicked[: len(driven)] = driven
        self.chance[: len(driven)] = flat[driven] * STEP_MS / SECOND_MS
        self.fired.zero_()
        left = round(milliseconds / STEP_MS)
        while left:
            steps = min(CHUNK_STEPS, left)
            self.advance(steps)
            left -= steps
        return self.fired.view(self.flies, self.cells).clone()

    def advance(self, steps: int) -> None:
        saved = self.state()
        while True:
            self.overflow.zero_()
            if steps == CHUNK_STEPS:
                self.recorded().replay()
            else:
                for _ in range(steps):
                    self.step()
            if not self.overflow.item():
                return
            self.spike_room *= GROWTH
            self.synapse_room *= GROWTH
            self.make_buffers()
            self.restore(saved)

    def step(self) -> None:
        arriving = self.waiting.index_select(0, self.slot)[0]
        cell, weight, too_many = synapses_of(
            arriving,
            self.count,
            self.first,
            self.target,
            self.weight,
            self.places,
            self.cells,
            self.size,
        )
        self.incoming_room.index_add_(0, cell, weight)
        spiking = update_cells(
            self.voltage,
            self.current,
            self.resting,
            self.incoming,
            self.driven,
        )
        spikes = torch.nonzero_static(spiking, size=self.spike_room, fill_value=self.size)[:, 0]
        # A full spike list may have left spikes out.
        self.overflow.logical_or_(too_many | (spikes[-1] < self.size))
        self.waiting.index_copy_(0, self.slot, spikes[None])
        counted = torch.where(spikes < self.size, spikes, self.size + self.spike_places)
        self.fired_room.index_add_(0, counted, torch.ones_like(counted, dtype=torch.float32))
        # The outside kick lands after the spike test and before the reset, as in the original,
        # so a cell that just fired keeps its reset voltage.
        hit = torch.rand(self.driven_room, generator=self.random, device="cuda") < self.chance
        hit &= ~spiking[self.kicked]
        self.voltage.index_add_(0, self.kicked, hit.to(self.voltage.dtype) * KICK_MV)
        self.slot.add_(1).remainder_(DELAY_STEPS)

    def recorded(self) -> torch.cuda.CUDAGraph:
        if self.graph is not None:
            return self.graph
        saved = self.state()
        side = torch.cuda.Stream()
        side.wait_stream(torch.cuda.current_stream())
        with torch.cuda.stream(side):
            for _ in range(WARM_STEPS):
                self.step()
        torch.cuda.current_stream().wait_stream(side)
        graph = torch.cuda.CUDAGraph()
        with torch.cuda.graph(graph):
            for _ in range(CHUNK_STEPS):
                self.step()
        self.restore(saved)
        self.graph = graph
        return graph

    def state(self) -> dict[str, torch.Tensor]:
        names = ("voltage", "current", "resting", "fired", "slot", "waiting")
        return {name: getattr(self, name).clone() for name in names}

    def restore(self, saved: dict[str, torch.Tensor]) -> None:
        self.incoming_room.zero_()
        for name, value in saved.items():
            if name == "waiting":
                self.waiting.fill_(self.size)
                self.waiting[:, : value.shape[1]] = value
                continue
            getattr(self, name).copy_(value)
