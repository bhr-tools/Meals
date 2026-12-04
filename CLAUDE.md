# Meals

Meal planner (next 7 days, lunch/dinner), recipes and a shopping list by aisle; Go + SQLite + vanilla JS on the shared kit (`github.com/bhr-tools/kit`, vendored).

Read `~/Dev/bhr-tools/Kit/CONVENTIONS.md` before changing the interface; a fix here is checked in the other apps.

- Go tests: `nix shell nixpkgs#go -c go test ./...`
- JS tests: `nix shell nixpkgs#nodejs -c node --import ./vendor/github.com/bhr-tools/kit/web/node/register.mjs --test "tests/js/*.test.mjs"`
- e2e (Playwright from nixpkgs): `tests/e2e/run.sh` (screenshots in `tests/e2e/out`)
- Before/after screenshots: `APP=Meals SCRIPT=shots-meals.py ~/Dev/bhr-tools/Kit/tools/run.sh <rev|WORK> <port> <dir>`
- Kit bump: `go get github.com/bhr-tools/kit@vX && go mod vendor`
