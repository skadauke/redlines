#!/bin/sh
# Puts docs/demo back as the last commit has it: the documents as they were, and nothing a run added
# (the Word export, a saved copy). Run it from anywhere inside the checkout.
set -eu
cd "$(git rev-parse --show-toplevel)"
git restore --source=HEAD --staged --worktree -- docs/demo
git clean -fdq -- docs/demo
echo "docs/demo is as it was."
