"""The whole fly brain of Shiu et al. (Nature 2024) on the GPU, for several flies at once.

Same equations and constants as https://github.com/philshiu/Drosophila_brain_model: every cell leaks,
fires at a threshold and passes its synapse counts on. Nothing in it is trained.

Each 0.1 ms step is four GPU kernels and the CPU never waits on one inside a run:
- a pass over every cell (leak, spike test, reset) that also lists the cells that fired;
- the outside kick on the driven cells;
- one program per spike arriving from DELAY_STEPS ago, adding its synapses to the cells it reaches;
- a tiny one that moves on to the next step.
Each block of CHUNK_STEPS steps is recorded once as a CUDA graph and replayed. If a step fires more
cells than the spike list holds, the block runs again with a bigger list, so no spike is dropped.
"""

import math
from pathlib import Path

import numpy as np
import torch
import triton
import triton.language as tl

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
# A spike list per step for the delay, plus the one being written.
SLOTS = DELAY_STEPS + 1
# resting counts down to AWAKE and stays there. A cell is awake when resting <= 0; one at AWAKE
# was awake before this step's pass too, which is when the original lets input in. A driven cell
# that just fired gets JUST_FIRED instead of a rest: awake next step, but no kick and no input in
# this one.
AWAKE = -1
JUST_FIRED = -2
# 20 ms, one step of whole_brain.py, is recorded as one graph.
CHUNK_STEPS = 200
# Steps run before recording a graph, so every kernel is compiled first.
WARM_STEPS = 3
CELL_BLOCK = 1024
# Most cells have about 106 synapses; the busiest has 9783.
SYNAPSE_BLOCK = 512
KICK_BLOCK = 256
# Room per fly in one step's spike list. Measured under full smell on the calmed wiring: 13
# spikes on average, at most 31.
SPIKES_PER_FLY = 64
DRIVEN_PER_FLY = 4096
GROWTH = 2
# Philox random numbers take a 64-bit seed and a counter. Each step's seed is the brain's seed in
# the high 32 bits and the step in the low ones, so no two brains or steps share their numbers.
SEED_SHIFT = 32
# The kernels only see module values wrapped as Triton constants.
KERNEL_KEEP_VOLTAGE = tl.constexpr(KEEP_VOLTAGE)
KERNEL_KEEP_CURRENT = tl.constexpr(KEEP_CURRENT)
KERNEL_SHARE = tl.constexpr(SHARE)
KERNEL_THRESHOLD_MV = tl.constexpr(THRESHOLD_MV)
KERNEL_KICK_MV = tl.constexpr(KICK_MV)
KERNEL_REFRACTORY_STEPS = tl.constexpr(REFRACTORY_STEPS)
KERNEL_AWAKE = tl.constexpr(AWAKE)
KERNEL_JUST_FIRED = tl.constexpr(JUST_FIRED)
KERNEL_SLOTS = tl.constexpr(SLOTS)


@triton.jit
def update_cells(
    voltage,
    current,
    resting,
    driven,
    fired,
    spikes,
    counts,
    clock,
    overflow,
    size,
    room,
    BLOCK: tl.constexpr,
):
    """One step for a block of cells: leak, spike test and reset, and list the cells that fired."""
    cell = tl.program_id(0) * BLOCK + tl.arange(0, BLOCK)
    inside = cell < size
    step = tl.load(clock)
    volts = tl.load(voltage + cell, mask=inside, other=0.0)
    amps = tl.load(current + cell, mask=inside, other=0.0)
    rest_left = tl.load(resting + cell, mask=inside, other=KERNEL_AWAKE).to(tl.int32)
    is_driven = tl.load(driven + cell, mask=inside, other=0) != 0
    awake = rest_left <= 0
    volts = tl.where(awake, volts * KERNEL_KEEP_VOLTAGE + amps * KERNEL_SHARE, volts)
    amps = tl.where(awake, amps * KERNEL_KEEP_CURRENT, amps)
    spiking = (volts > KERNEL_THRESHOLD_MV) & awake & inside
    # A cell driven from outside has no rest after firing, as in the original.
    rest_after = tl.where(is_driven, KERNEL_JUST_FIRED, KERNEL_REFRACTORY_STEPS)
    rest_left = tl.where(spiking, rest_after, tl.maximum(rest_left - 1, KERNEL_AWAKE))
    tl.store(voltage + cell, tl.where(spiking, 0.0, volts), mask=inside)
    tl.store(current + cell, tl.where(spiking, 0.0, amps), mask=inside)
    tl.store(resting + cell, rest_left.to(tl.int8), mask=inside)
    tl.store(fired + cell, tl.load(fired + cell, mask=spiking) + 1, mask=spiking)
    slot = step % KERNEL_SLOTS
    place = tl.atomic_add(counts + slot + cell * 0, 1, mask=spiking)
    tl.store(spikes + slot * room + place, cell, mask=spiking & (place < room))
    tl.store(overflow + cell * 0, 1, mask=spiking & (place >= room))


@triton.jit
def kick(voltage, resting, kicked, chance, clock, seed, BLOCK: tl.constexpr):
    """The outside kick on the driven cells. It lands after the spike test and before the reset
    in the original, so a cell that just fired keeps its reset voltage."""
    number = tl.program_id(0) * BLOCK + tl.arange(0, BLOCK)
    odds = tl.load(chance + number)
    cell = tl.load(kicked + number)
    fired_now = tl.load(resting + cell) == KERNEL_JUST_FIRED
    hit = (tl.rand(seed + tl.load(clock), number) < odds) & ~fired_now
    tl.store(voltage + cell, tl.load(voltage + cell) + KERNEL_KICK_MV, mask=hit)


@triton.jit
def deliver(
    spikes,
    counts,
    clock,
    count,
    first,
    target,
    weight,
    resting,
    current,
    cells,
    room,
    BLOCK: tl.constexpr,
):
    """One program per spike that left DELAY_STEPS steps ago: add its synapses to the current
    of every cell it reaches that was awake before this step and did not just fire."""
    number = tl.program_id(0)
    slot = (tl.load(clock) + 1) % KERNEL_SLOTS
    if number >= tl.minimum(tl.load(counts + slot), room):
        return
    spike = tl.load(spikes + slot * room + number)
    source = spike % cells
    fly_start = spike - source
    start = tl.load(first + source)
    synapses = tl.load(count + source)
    for done in range(0, synapses, BLOCK):
        link = done + tl.arange(0, BLOCK)
        real = link < synapses
        reached = fly_start + tl.load(target + start + link, mask=real, other=0)
        # Input reaching a resting cell is lost, as in the original.
        open_cell = tl.load(resting + reached, mask=real, other=0) == KERNEL_AWAKE
        strength = tl.load(weight + start + link, mask=real, other=0.0)
        tl.atomic_add(current + reached, strength, mask=real & open_cell)


@triton.jit
def next_step(counts, clock):
    """Empty the spike list the next step writes into, and count the step."""
    step = tl.load(clock)
    tl.store(counts + (step + 1) % KERNEL_SLOTS, 0)
    tl.store(clock, step + 1)


class WholeFly:
    """Cells are counted from rest, so the resting and reset voltage is 0."""

    def __init__(self, wiring: Path, flies: int, seed: int = 0) -> None:
        saved = np.load(wiring)
        self.ids = saved["ids"]
        self.flies = flies
        self.cells = len(self.ids)
        self.size = flies * self.cells
        by_source = np.argsort(saved["source"], kind="stable")
        counts = np.bincount(saved["source"], minlength=self.cells)
        self.count = torch.tensor(counts, dtype=torch.int32).cuda()
        self.first = torch.tensor(np.concatenate([[0], np.cumsum(counts)[:-1]])).cuda()
        self.target = torch.tensor(saved["target"][by_source].astype(np.int32)).cuda()
        weights = saved["weight"][by_source].astype(np.float32) * SYNAPSE_MV
        self.weight = torch.tensor(weights).cuda()
        self.seed = seed << SEED_SHIFT
        self.voltage = torch.zeros(self.size, device="cuda")
        self.current = torch.zeros(self.size, device="cuda")
        self.resting = torch.full((self.size,), AWAKE, dtype=torch.int8, device="cuda")
        self.fired = torch.zeros(self.size, device="cuda")
        self.driven = torch.zeros(self.size, dtype=torch.int8, device="cuda")
        self.driven_room = flies * DRIVEN_PER_FLY
        self.make_kick_list()
        self.clock = torch.zeros(1, dtype=torch.int32, device="cuda")
        self.counts = torch.zeros(SLOTS, dtype=torch.int32, device="cuda")
        self.overflow = torch.zeros(1, dtype=torch.int32, device="cuda")
        self.room = flies * SPIKES_PER_FLY
        self.spikes = torch.zeros(SLOTS, self.room, dtype=torch.int32, device="cuda")
        self.graph: torch.cuda.CUDAGraph | None = None

    def make_kick_list(self) -> None:
        """The driven cells and their chance of a kick per step. Empty places point at different
        cells with no chance, so the kick kernel never needs a bounds check."""
        self.driven_room = triton.cdiv(self.driven_room, KICK_BLOCK) * KICK_BLOCK
        self.kicked = torch.arange(self.driven_room, dtype=torch.int32, device="cuda")
        self.chance = torch.zeros(self.driven_room, device="cuda")
        self.graph = None

    def run(self, milliseconds: float, drive: torch.Tensor) -> torch.Tensor:
        """Run on. drive is every cell's outside firing rate in Hz, flies by cells.

        Returns how often each cell fired.
        """
        flat = drive.flatten()
        self.driven.copy_(flat > 0)
        driven = self.driven.nonzero()[:, 0]
        if len(driven) > self.driven_room:
            self.driven_room = len(driven) * GROWTH
            self.make_kick_list()
        torch.arange(self.driven_room, out=self.kicked).remainder_(self.size)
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
            self.room *= GROWTH
            self.spikes = torch.zeros(SLOTS, self.room, dtype=torch.int32, device="cuda")
            self.graph = None
            self.restore(saved)

    def step(self) -> None:
        update_cells[(triton.cdiv(self.size, CELL_BLOCK),)](
            self.voltage,
            self.current,
            self.resting,
            self.driven,
            self.fired,
            self.spikes,
            self.counts,
            self.clock,
            self.overflow,
            self.size,
            self.room,
            BLOCK=CELL_BLOCK,
        )
        kick[(self.driven_room // KICK_BLOCK,)](
            self.voltage,
            self.resting,
            self.kicked,
            self.chance,
            self.clock,
            self.seed,
            BLOCK=KICK_BLOCK,
        )
        deliver[(self.room,)](
            self.spikes,
            self.counts,
            self.clock,
            self.count,
            self.first,
            self.target,
            self.weight,
            self.resting,
            self.current,
            self.cells,
            self.room,
            BLOCK=SYNAPSE_BLOCK,
        )
        next_step[(1,)](self.counts, self.clock)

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
        names = ("voltage", "current", "resting", "fired", "clock", "counts", "spikes")
        return {name: getattr(self, name).clone() for name in names}

    def restore(self, saved: dict[str, torch.Tensor]) -> None:
        for name, value in saved.items():
            if name == "spikes":
                self.spikes.zero_()
                self.spikes[:, : value.shape[1]] = value
                continue
            getattr(self, name).copy_(value)
