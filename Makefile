.PHONY: dev api web test build run

api:            ## run the control plane API on :8080
	cd backend && go run ./cmd/orbitkube

web:            ## run the console dev server on :5173 (proxies /api)
	cd web && npm install && npm run dev

dev:            ## API + console together
	$(MAKE) -j2 api web

test:
	cd backend && go test ./...

build:          ## single binary + built UI
	cd web && npm install && npm run build
	cd backend && go build -o ../bin/orbitkube ./cmd/orbitkube

run: build      ## serve built UI + API on :8080
	./bin/orbitkube -ui web/dist
