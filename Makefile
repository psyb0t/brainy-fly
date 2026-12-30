SHELL := /bin/bash
.DEFAULT_GOAL := help
.DELETE_ON_ERROR:

DEV_IMAGE := brainy-fly-dev
UID := $(shell id -u)
GID := $(shell id -g)

DATA := data
UPSTREAM := $(DATA)/upstream
WIRING := $(DATA)/wiring
EYE := $(DATA)/eye
NEAR := $(DATA)/near
ANSWERS := $(DATA)/answers
DAY := $(DATA)/day
MARKET := $(DATA)/market
BODY := $(DATA)/body/body.json
PAGE := website/index.html
TRADING_PAGE := website/trading.html
IMAGE_STAMP := $(DATA)/.dev-image

# The release-age gate for Python: nothing published after this moment is resolved.
EXCLUDE_NEWER := 2026-12-19T00:00:00Z
TORCH_INDEX := https://download.pytorch.org/whl/cu126
PNPM_VERSION := 10.34.10

# Which pretrained flyvis eye to use, out of the 50 its authors trained.
FLY := 000
MEASURE_SEEDS := 1 2 3 4 5 6 7 8
MEASURE_SECONDS := 14
# The first this many measured meadows fit the calibration, the rest score it.
LEARN_MEADOWS := 5
NEAR_SEEDS := 100 200 300 400 500 600
# Each eye brain on the GPU takes about 5 GB, so two at a time fit a 16 GB card.
NEAR_PARALLEL := 2
ANSWER_RUNS := 1 2 3 4
ANSWER_PARALLEL := 4
DAY_SECONDS := 60
FIRST_SEED := 1000
FLIES := 16
PORT := 8000
# The market the candle field trades is a market directory, bars.csv and terms.json, in the format
# of docs/candle-field.md#the-market-format. MARKET_DIR names one that something else wrote, such
# as an exporter of a trading platform. Without it, src/market_api.py writes one from the market
# data API at MARKET_DATA_URL (set it in .env, see .env.example), with the account and the lots
# below, which the API does not keep: the deposit, the leverage, the smallest lot, the lot step and
# the largest lot, and the stop out as a margin level in percent (0 for none).
MARKET_DIR :=
MARKET_BROKER := roboforex-pro
MARKET_SYMBOL := EURUSD
MARKET_TIMEFRAME := H1
MARKET_FROM := 2026-09-15
MARKET_TO := 2026-11-30
MARKET_DEPOSIT := 10000
MARKET_LEVERAGE := 100
MARKET_LOTS := 0.01 0.01 100
MARKET_STOP_OUT := 50
# Trading starts on this day; the warm-up bars before it set the brain's first levels. The page
# names the market MARKET_NAME. With MARKET_DIR both are "terms", the trading_from and the name of
# its terms.json, unless given on the command line.
FIRST_TRADING_DAY := 2026-11-02
MARKET_NAME = $(MARKET_SYMBOL) $(MARKET_TIMEFRAME)
ifneq ($(MARKET_DIR),)
FIRST_TRADING_DAY := terms
MARKET_NAME := terms
endif
WARM_BARS := 120
TRADING_FLIES := 10
COIN_FLIPS := 100
TRADING_SEED := 1
# The trading page replays the last SHOWN_BARS traded bars, 0 for all of them. The eye's pictures,
# about 29 kB a bar, are kept only for those, so a run of years still makes a page that opens;
# trades.json keeps every bar's money and senses.
SHOWN_BARS := 0

-include .env
export MARKET_DATA_URL

# Triton compiles the whole brain's GPU kernels on a run's first steps; keeping what it built
# under data/ saves that on every later run.
TRITON_CACHE := /work/$(DATA)/triton-cache
RUN_BASE := docker run --rm --init --user $(UID):$(GID) -e HOME=/tmp \
	-e TRITON_CACHE_DIR=$(TRITON_CACHE) -v $(CURDIR):/work -w /work
DEV_RUN := $(RUN_BASE) --network none $(DEV_IMAGE)
DEV_RUN_GPU := $(RUN_BASE) --network none --gpus all $(DEV_IMAGE)
DEV_RUN_NET := $(RUN_BASE) -e MARKET_DATA_URL $(DEV_IMAGE)

# The brainy-fly image (Dockerfile.run): the dev image with the prepared models and the code.
RUN_IMAGE := brainy-fly
# What the image carries already built. Inside it, scripts/image_entry.sh keeps make from remaking
# any of these, because the image has no raw downloads to remake them from.
BAKED := $(IMAGE_STAMP) $(UPSTREAM)/.fetched $(WIRING)/calmed.npz $(WIRING)/readout.npz \
	$(EYE)/brain.json $(EYE)/calibration.json $(EYE)/flight.json $(NEAR)/near.json $(BODY) \
	src/kernel.generated.js
# A market directory from MARKET_DIR lives outside the repository, so its step sees it read-only
# at /market.
SOURCE_RUN := $(RUN_BASE) --network none -v $(abspath $(MARKET_DIR)):/market:ro $(DEV_IMAGE)
SOURCE_DIR := /market
# Inside the image every step runs right there, with no container around it, and the market
# directory is wherever it was mounted.
ifeq ($(IN_IMAGE),1)
DEV_RUN :=
DEV_RUN_GPU :=
DEV_RUN_NET :=
SOURCE_RUN :=
SOURCE_DIR := $(MARKET_DIR)
endif
# Without MARKET_DIR the market directory is the one market_api.py writes.
API_MARKET := $(MARKET)/api
SOURCE_FILES := $(MARKET_DIR)/bars.csv $(MARKET_DIR)/terms.json
ifeq ($(MARKET_DIR),)
SOURCE_RUN := $(DEV_RUN)
SOURCE_DIR := $(API_MARKET)
SOURCE_FILES := $(API_MARKET)/terms.json
endif

.PHONY: help dev-image shell pkg-lock fetch wiring eye near body answers days market market-check trades \
	trading-page build test image baked \
	serve format lint lint-fix clean clean-all

help: ## List supported operations
	@awk 'BEGIN {FS = ":.*## "}; /^[a-zA-Z0-9_.-]+:.*## / {printf "%-10s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

$(IMAGE_STAMP): Dockerfile.dev requirements.lock requirements-torch.lock package.json pnpm-lock.yaml pnpm-workspace.yaml
	docker build -f Dockerfile.dev --build-arg USER_ID=$(UID) --build-arg GROUP_ID=$(GID) -t $(DEV_IMAGE) .
	mkdir -p $(DATA)
	touch $@

dev-image: $(IMAGE_STAMP) ## Build the image every step runs in (CUDA, torch, flyvis, node)

shell: $(IMAGE_STAMP) ## Open a shell in the image with the GPU
	$(RUN_BASE) -it --gpus all $(DEV_IMAGE) bash

pkg-lock: $(IMAGE_STAMP) ## Regenerate the Python and JS lockfiles under the current pins
	$(DEV_RUN_NET) bash -ceu ' \
		uv pip compile -q --python-platform x86_64-manylinux_2_28 --generate-hashes \
			--exclude-newer $(EXCLUDE_NEWER) requirements.in -o requirements.lock; \
		uv pip compile -q --no-deps --python-platform x86_64-manylinux_2_28 --generate-hashes \
			--index-url $(TORCH_INDEX) requirements-torch.in -o requirements-torch.lock; \
		npx -y pnpm@$(PNPM_VERSION) install --lockfile-only --ignore-scripts'

fetch: $(UPSTREAM)/.fetched ## Download the authors' model, FlyWire annotations, flybody and the pretrained eyes

$(UPSTREAM)/.fetched: scripts/fetch.sh | $(IMAGE_STAMP)
	$(DEV_RUN_NET) scripts/fetch.sh $(UPSTREAM)
	touch $@

wiring: $(WIRING)/calmed.npz ## Turn the published wiring into the files the whole brain runs on

$(WIRING)/calmed.npz: src/prepare_wiring.py $(UPSTREAM)/.fetched
	$(DEV_RUN) python src/prepare_wiring.py $(UPSTREAM)/shiu $(UPSTREAM)/annotations.tsv $(WIRING)

test: $(WIRING)/calmed.npz $(EYE)/brain.json ## Compare both brains with their authors' own results
	$(DEV_RUN_GPU) python src/check_whole_fly.py $(WIRING)
	$(DEV_RUN) node src/check_brain.js $(EYE)/brain.json $(EYE)/brain-check.json

$(EYE)/brain.json: src/export_brain.py $(UPSTREAM)/.fetched
	mkdir -p $(EYE)
	$(DEV_RUN) python src/export_brain.py $(FLY) $@ $(EYE)/brain-check.json

src/kernel.generated.js: src/kernel.ts scripts/build_kernel.sh | $(IMAGE_STAMP)
	$(DEV_RUN) scripts/build_kernel.sh src/kernel.ts $(EYE)/kernel.wasm $@

$(EYE)/calibration.json: src/measure.js src/judge.js $(EYE)/brain.json src/kernel.generated.js
	mkdir -p $(EYE)/rows
	$(DEV_RUN) bash -ceu 'printf "%s\n" $(MEASURE_SEEDS) | xargs -P 0 -I{} \
		node src/measure.js $(EYE)/brain.json {} $(MEASURE_SECONDS) $(EYE)/rows/{}.json'
	$(DEV_RUN) node src/judge.js $@ $(LEARN_MEADOWS) $(foreach seed,$(MEASURE_SEEDS),$(EYE)/rows/$(seed).json)

eye: $(EYE)/flight.json ## Calibrate the eye brain's readings and record the pushed-around flight

$(EYE)/flight.json: src/record.js $(EYE)/calibration.json
	$(DEV_RUN_GPU) node src/record.js $(EYE)/brain.json $(EYE)/brain-check.json $(EYE)/calibration.json $@

near: $(NEAR)/near.json ## Learn how the motion cells tell that something is close

$(NEAR)/near.json: src/record_near.js src/fit_near.py $(EYE)/brain.json src/kernel.generated.js
	mkdir -p $(NEAR)
	$(DEV_RUN_GPU) bash -ceu 'printf "%s\n" $(NEAR_SEEDS) | xargs -P $(NEAR_PARALLEL) -I{} \
		node src/record_near.js $(EYE)/brain.json {} $(NEAR)/{}.bin'
	$(DEV_RUN_GPU) python src/fit_near.py $@ $(foreach seed,$(NEAR_SEEDS),$(NEAR)/$(seed).bin)

body: $(BODY) ## Export flybody's fruit fly for the page

$(BODY): src/export_body.py $(UPSTREAM)/.fetched
	mkdir -p $(dir $@)
	$(DEV_RUN) python src/export_body.py $(UPSTREAM)/flybody/flybody/fruitfly/assets/fruitfly.xml $@

answers: $(WIRING)/readout.npz ## Record the whole brain's answers to random senses and fit the readout

$(WIRING)/readout.npz: src/record_answers.py src/fit_answers.py src/whole_brain.py src/whole_fly.py $(WIRING)/calmed.npz
	mkdir -p $(ANSWERS)
	$(DEV_RUN_GPU) bash -ceu 'printf "%s\n" $(ANSWER_RUNS) | xargs -P $(ANSWER_PARALLEL) -I{} \
		python src/record_answers.py $(WIRING)/calmed.npz $(WIRING)/groups.npz {} $(ANSWERS)/{}.npz'
	$(DEV_RUN) python src/fit_answers.py $(WIRING)/groups.npz $@ $(foreach run,$(ANSWER_RUNS),$(ANSWERS)/$(run).npz)

days: $(DAY)/day.json ## Let flies loose in open meadows, with and without a nose

$(DAY)/day.json: src/record_day.js src/wanderer.js src/whole_gpu.js $(EYE)/flight.json $(NEAR)/near.json $(WIRING)/readout.npz
	mkdir -p $(DAY)
	$(DEV_RUN_GPU) node src/record_day.js $(EYE)/brain.json $(EYE)/calibration.json $(NEAR)/near.json \
		$(DAY)/no-nose.json $(DAY_SECONDS) $(FIRST_SEED) $(FLIES) nose
	$(DEV_RUN_GPU) node src/record_day.js $(EYE)/brain.json $(EYE)/calibration.json $(NEAR)/near.json \
		$@ $(DAY_SECONDS) $(FIRST_SEED) $(FLIES)

market: $(MARKET)/market.json ## Load the market's bars and costs and work out what the fly smells

market-check: $(SOURCE_FILES) ## Check a market directory (MARKET_DIR, or the API's) and say what it holds
	$(SOURCE_RUN) python src/market_format.py $(SOURCE_DIR)

$(API_MARKET)/terms.json: src/market_api.py src/market_format.py
	$(DEV_RUN_NET) python src/market_api.py $(MARKET_BROKER) $(MARKET_SYMBOL) $(MARKET_TIMEFRAME) \
		$(MARKET_FROM) $(MARKET_TO) $(MARKET_DEPOSIT) $(MARKET_LEVERAGE) $(MARKET_LOTS) \
		$(MARKET_STOP_OUT) $(API_MARKET)

$(MARKET)/market.json: src/market_senses.py src/market_format.py $(SOURCE_FILES)
	mkdir -p $(MARKET)
	$(SOURCE_RUN) python src/market_senses.py $(SOURCE_DIR) $(FIRST_TRADING_DAY) $(WARM_BARS) \
		"$(MARKET_NAME)" $@

trades: $(MARKET)/trades.json ## Let flies and coin flippers trade the market with the same book

$(MARKET)/trades.json: src/record_trades.js src/trader.js src/book.js src/candle_field.js \
		src/whole_gpu.js $(EYE)/flight.json $(NEAR)/near.json $(WIRING)/readout.npz $(MARKET)/market.json
	$(DEV_RUN_GPU) node src/record_trades.js $(EYE)/brain.json $(EYE)/calibration.json \
		$(NEAR)/near.json $(MARKET)/market.json $@ $(TRADING_FLIES) $(COIN_FLIPS) $(TRADING_SEED) \
		$(SHOWN_BARS)

$(MARKET)/page-trades.json: src/window_trades.js $(MARKET)/trades.json
	$(DEV_RUN) node src/window_trades.js $(MARKET)/trades.json $@

build: $(PAGE) $(TRADING_PAGE) ## Build everything and write the meadow and trading pages to website/

$(PAGE) $(TRADING_PAGE) &: src/assemble.js src/view.js src/candles.js src/page.html $(BODY) \
		$(EYE)/flight.json $(DAY)/day.json $(MARKET)/page-trades.json
	$(DEV_RUN) node src/assemble.js $(BODY) $(EYE)/flight.json $(DAY)/day.json $(DAY)/no-nose.json \
		$(MARKET)/page-trades.json $(PAGE) $(TRADING_PAGE)

trading-page: $(MARKET)/page-trades.json ## Write only the trading page, without recording the meadow
	$(DEV_RUN) node src/assemble.js --trading $(BODY) $(EYE)/flight.json $(MARKET)/page-trades.json \
		$(TRADING_PAGE)

image: $(BAKED) ## Build the brainy-fly image: the models, then the code on top
	docker build -f Dockerfile.run --build-arg DEV_IMAGE=$(DEV_IMAGE) --build-arg USER_ID=$(UID) \
		--build-arg GROUP_ID=$(GID) -t $(RUN_IMAGE) .

baked: ## List the files the brainy-fly image carries already built
	@echo $(BAKED)

serve: $(IMAGE_STAMP) ## Serve website/ on http://127.0.0.1:8000
	$(RUN_BASE) -p 127.0.0.1:$(PORT):$(PORT) $(DEV_IMAGE) python -m http.server $(PORT) -d website

format: $(IMAGE_STAMP) ## Format the Python and JS sources
	$(DEV_RUN) bash -ceu 'ruff check --fix src && ruff format src && prettier --write --log-level warn "src/**/*.{js,ts,html}"'

lint: $(IMAGE_STAMP) ## Check formatting and lint every source
	$(DEV_RUN) bash -ceu 'ruff format --check src && ruff check src \
		&& prettier --check --log-level warn "src/**/*.{js,ts,html}" \
		&& for file in src/*.js; do node --check "$$file"; done \
		&& shellcheck scripts/*.sh'

lint-fix: format ## Format, then run every check
	@$(MAKE) lint

clean: ## Remove everything built from the downloads, keeping the downloads
	rm -rf $(WIRING) $(EYE) $(NEAR) $(ANSWERS) $(DAY) $(MARKET) $(DATA)/body src/kernel.generated.js

clean-all: clean ## Also remove the downloads and the image stamp
	rm -rf $(DATA)
