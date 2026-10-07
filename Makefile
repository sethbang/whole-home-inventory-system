# Convenience wrapper around bin/whis. Either entrypoint works equivalently;
# `make up` / `make down` / `make certs` exist purely for users who reach for
# `make` first. All real logic lives in bin/whis.
#
# Extra flags pass through via ARGS, e.g.:
#   make up ARGS="--profile worker"
#   make logs ARGS=backend

WHIS := ./bin/whis
ARGS ?=

.DEFAULT_GOAL := help
.PHONY: help up down certs logs nas-up nas-down nas-logs

help:
	@echo "make targets (thin aliases for bin/whis):"
	@echo "  make up        [ARGS=...]  Build + start the dev stack"
	@echo "  make down                  Stop the stack and the mDNS publisher"
	@echo "  make certs                 Regenerate certs (host-side)"
	@echo "  make logs      [ARGS=svc]  Tail compose logs"
	@echo "  make nas-up    [ARGS=...]  Start the NAS stack"
	@echo "  make nas-down              Stop the NAS stack"
	@echo "  make nas-logs  [ARGS=svc]  Tail NAS compose logs"
	@echo ""
	@echo "Example: make up ARGS=\"--profile worker\""
	@echo ""
	@echo "---- bin/whis help ----"
	@$(WHIS) help

up:
	@$(WHIS) up $(ARGS)

down:
	@$(WHIS) down $(ARGS)

certs:
	@$(WHIS) certs $(ARGS)

logs:
	@$(WHIS) logs $(ARGS)

nas-up:
	@$(WHIS) nas up $(ARGS)

nas-down:
	@$(WHIS) nas down $(ARGS)

nas-logs:
	@$(WHIS) nas logs $(ARGS)
